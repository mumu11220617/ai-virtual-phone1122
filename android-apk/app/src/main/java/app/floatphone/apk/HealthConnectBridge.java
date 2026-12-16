package app.floatphone.apk;

import android.content.Context;
import android.content.pm.PackageManager;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.HealthPermissions;
import android.health.connect.ReadRecordsRequestUsingFilters;
import android.health.connect.ReadRecordsResponse;
import android.health.connect.TimeInstantRangeFilter;
import android.health.connect.TimeRangeFilter;
import android.health.connect.datatypes.ActiveCaloriesBurnedRecord;
import android.health.connect.datatypes.ExerciseSessionRecord;
import android.health.connect.datatypes.SleepSessionRecord;
import android.health.connect.datatypes.StepsRecord;
import android.os.OutcomeReceiver;

import org.json.JSONObject;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Android 14+ Health Connect 原生读取桥。 */
public class HealthConnectBridge {
    public static final String[] PERMISSIONS = new String[]{
            HealthPermissions.READ_STEPS,
            HealthPermissions.READ_SLEEP,
            HealthPermissions.READ_ACTIVE_CALORIES_BURNED,
            HealthPermissions.READ_EXERCISE,
    };

    private final Context context;

    public HealthConnectBridge(Context context) {
        this.context = context;
    }

    public boolean isSupported() {
        try {
            return context.getSystemService(HealthConnectManager.class) != null;
        } catch (Throwable t) {
            return false;
        }
    }

    public boolean hasPermissions() {
        for (String permission : PERMISSIONS) {
            if (context.checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }

    public String readDayJson(String dateKey) {
        try {
            if (!isSupported()) return "{\"error\":\"unsupported\"}";
            if (!hasPermissions()) return "{\"error\":\"permission\"}";
            HealthConnectManager manager = context.getSystemService(HealthConnectManager.class);
            if (manager == null) return "{\"error\":\"unsupported\"}";

            LocalDate localDate = LocalDate.parse(dateKey);
            ZoneId zone = ZoneId.systemDefault();
            ZonedDateTime dayStartZ = localDate.atStartOfDay(zone);
            ZonedDateTime dayEndZ = localDate.plusDays(1).atStartOfDay(zone);
            Instant dayStart = dayStartZ.toInstant();
            Instant dayEnd = dayEndZ.toInstant();
            Instant sleepQueryStart = dayStart.minus(Duration.ofHours(12));

            TimeRangeFilter dayFilter = new TimeInstantRangeFilter.Builder()
                    .setStartTime(dayStart)
                    .setEndTime(dayEnd)
                    .build();
            TimeRangeFilter sleepFilter = new TimeInstantRangeFilter.Builder()
                    .setStartTime(sleepQueryStart)
                    .setEndTime(dayEnd)
                    .build();

            long steps = 0;
            List<StepsRecord> stepsRecords = readRecords(manager, StepsRecord.class, dayFilter);
            if (stepsRecords != null) {
                for (StepsRecord record : stepsRecords) steps += record.getCount();
            }

            double activeKcal = 0;
            List<ActiveCaloriesBurnedRecord> calorieRecords = readRecords(manager, ActiveCaloriesBurnedRecord.class, dayFilter);
            if (calorieRecords != null) {
                for (ActiveCaloriesBurnedRecord record : calorieRecords) {
                    activeKcal += record.getEnergy().getInCalories();
                }
            }

            long exerciseMinutes = 0;
            List<ExerciseSessionRecord> exerciseRecords = readRecords(manager, ExerciseSessionRecord.class, dayFilter);
            if (exerciseRecords != null) {
                for (ExerciseSessionRecord record : exerciseRecords) {
                    long mins = durationOverlapMinutes(record.getStartTime(), record.getEndTime(), dayStart, dayEnd);
                    exerciseMinutes += Math.max(0, Math.min(24 * 60, mins));
                }
            }

            long sleepMinutes = 0;
            Instant sleepAt = null;
            Instant wakeAt = null;
            List<SleepSessionRecord> sleepRecords = readRecords(manager, SleepSessionRecord.class, sleepFilter);
            if (sleepRecords != null) {
                for (SleepSessionRecord record : sleepRecords) {
                    Instant start = record.getStartTime();
                    Instant end = record.getEndTime();
                    long mins = durationOverlapMinutes(start, end, dayStart.minus(Duration.ofHours(12)), dayEnd);
                    if (mins <= 0) continue;
                    if (sleepAt == null || start.isBefore(sleepAt)) sleepAt = start;
                    if (wakeAt == null || end.isAfter(wakeAt)) wakeAt = end;
                    sleepMinutes += mins;
                }
            }
            if (sleepMinutes > 24 * 60) sleepMinutes = 24 * 60;

            JSONObject out = new JSONObject();
            out.put("date", dateKey);
            if (steps > 0) out.put("steps", steps);
            if (activeKcal > 0) out.put("activeKcal", Math.round(activeKcal));
            if (exerciseMinutes > 0) out.put("exerciseMinutes", exerciseMinutes);
            if (sleepMinutes > 0) out.put("sleepDurationMin", sleepMinutes);
            DateTimeFormatter hm = DateTimeFormatter.ofPattern("HH:mm").withZone(zone);
            if (sleepAt != null) out.put("sleepAt", hm.format(sleepAt));
            if (wakeAt != null) out.put("wakeAt", hm.format(wakeAt));
            return out.toString();
        } catch (Throwable t) {
            try {
                JSONObject err = new JSONObject();
                err.put("error", t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName());
                return err.toString();
            } catch (Throwable ignore) {
                return "{\"error\":\"read_failed\"}";
            }
        }
    }

    private <T extends android.health.connect.datatypes.Record> List<T> readRecords(
            HealthConnectManager manager,
            Class<T> recordClass,
            TimeRangeFilter filter,
            Context unused
    ) {
        return null;
    }

    private <T extends android.health.connect.datatypes.Record> List<T> readRecords(
            HealthConnectManager manager,
            Class<T> recordClass,
            TimeRangeFilter filter
    ) {
        try {
            ReadRecordsRequestUsingFilters<T> request = new ReadRecordsRequestUsingFilters.Builder<>(recordClass)
                    .setTimeRangeFilter(filter)
                    .setAscending(true)
                    .setPageSize(500)
                    .build();
            AtomicReference<List<T>> result = new AtomicReference<>();
            AtomicReference<Throwable> error = new AtomicReference<>();
            CountDownLatch latch = new CountDownLatch(1);
            manager.readRecords(request, context.getMainExecutor(),
                    new OutcomeReceiver<ReadRecordsResponse<T>, HealthConnectException>() {
                        @Override
                        public void onResult(ReadRecordsResponse<T> response) {
                            result.set(response.getRecords());
                            latch.countDown();
                        }

                        @Override
                        public void onError(HealthConnectException exception) {
                            error.set(exception);
                            latch.countDown();
                        }
                    });
            latch.await(15, TimeUnit.SECONDS);
            if (error.get() != null) throw new RuntimeException(error.get().getMessage());
            return result.get();
        } catch (Throwable t) {
            return null;
        }
    }

    private static long durationOverlapMinutes(Instant start, Instant end, Instant rangeStart, Instant rangeEnd) {
        if (start == null || end == null) return 0;
        Instant s = start.isAfter(rangeStart) ? start : rangeStart;
        Instant e = end.isBefore(rangeEnd) ? end : rangeEnd;
        if (!e.isAfter(s)) return 0;
        return Duration.between(s, e).toMinutes();
    }
}
