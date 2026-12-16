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
import org.json.JSONArray;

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
                    // 平台 Energy 的 getInCalories() 返回的是「小卡」(kcal × 1000)
                    activeKcal += record.getEnergy().getInCalories() / 1000.0;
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
            JSONArray stagesOut = new JSONArray();
            List<SleepSessionRecord> sleepRecords = readRecords(manager, SleepSessionRecord.class, sleepFilter);
            if (sleepRecords != null) {
                // 取睡眠窗口里最长的一段睡眠
                SleepSessionRecord best = null;
                long bestLength = 0;
                for (SleepSessionRecord record : sleepRecords) {
                    long length = Duration.between(record.getStartTime(), record.getEndTime()).toMillis();
                    if (length > bestLength) {
                        bestLength = length;
                        best = record;
                    }
                }
                if (best != null) {
                    long onset = -1;
                    long wake = -1;
                    long asleepMs = 0;
                    List<SleepSessionRecord.Stage> rawStages = best.getStages();
                    if (rawStages != null) {
                        for (SleepSessionRecord.Stage stage : rawStages) {
                            String name = stageName(stage.getType());
                            long startMs = stage.getStartTime().toEpochMilli();
                            long endMs = stage.getEndTime().toEpochMilli();
                            if (endMs <= startMs) continue;
                            JSONObject item = new JSONObject();
                            item.put("type", name);
                            item.put("start", startMs);
                            item.put("end", endMs);
                            stagesOut.put(item);
                            if (isAsleepStage(name)) {
                                asleepMs += (endMs - startMs);
                                if (onset < 0 || startMs < onset) onset = startMs;
                                if (endMs > wake) wake = endMs;
                            }
                        }
                    }
                    if (onset < 0 || wake <= onset) {
                        onset = best.getStartTime().toEpochMilli();
                        wake = best.getEndTime().toEpochMilli();
                        asleepMs = wake - onset;
                        stagesOut = new JSONArray();
                    }
                    sleepAt = Instant.ofEpochMilli(onset);
                    wakeAt = Instant.ofEpochMilli(wake);
                    sleepMinutes = Math.max(0, Math.min(24 * 60, Math.round(asleepMs / 60000.0)));
                }
            }

            JSONObject out = new JSONObject();
            out.put("date", dateKey);
            if (steps > 0) out.put("steps", steps);
            if (activeKcal > 0) out.put("activeKcal", Math.round(activeKcal));
            if (exerciseMinutes > 0) out.put("exerciseMinutes", exerciseMinutes);
            if (sleepMinutes > 0) out.put("sleepDurationMin", sleepMinutes);
            DateTimeFormatter hm = DateTimeFormatter.ofPattern("HH:mm").withZone(zone);
            if (sleepAt != null) out.put("sleepAt", hm.format(sleepAt));
            if (wakeAt != null) out.put("wakeAt", hm.format(wakeAt));
            if (stagesOut.length() > 0) out.put("stages", stagesOut);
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

    private static boolean isAsleepStage(String name) {
        return "light".equals(name) || "deep".equals(name) || "rem".equals(name) || "sleeping".equals(name);
    }

    private static String stageName(int type) {
        if (type == SleepSessionRecord.StageType.STAGE_TYPE_AWAKE
                || type == SleepSessionRecord.StageType.STAGE_TYPE_AWAKE_IN_BED
                || type == SleepSessionRecord.StageType.STAGE_TYPE_AWAKE_OUT_OF_BED) return "awake";
        if (type == SleepSessionRecord.StageType.STAGE_TYPE_SLEEPING_LIGHT) return "light";
        if (type == SleepSessionRecord.StageType.STAGE_TYPE_SLEEPING_DEEP) return "deep";
        if (type == SleepSessionRecord.StageType.STAGE_TYPE_SLEEPING_REM) return "rem";
        if (type == SleepSessionRecord.StageType.STAGE_TYPE_SLEEPING) return "sleeping";
        return "unknown";
    }

    private static long durationOverlapMinutes(Instant start, Instant end, Instant rangeStart, Instant rangeEnd) {
        if (start == null || end == null) return 0;
        Instant s = start.isAfter(rangeStart) ? start : rangeStart;
        Instant e = end.isBefore(rangeEnd) ? end : rangeEnd;
        if (!e.isAfter(s)) return 0;
        return Duration.between(s, e).toMinutes();
    }
}
