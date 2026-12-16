// 生活记录 App 的类型（精简自糯米机 types.ts，只保留生活记录用到的那部分）

export enum AppID {
    Bank = 'bank',
    LifeRecord = 'life_record',
}

export type LifeRecordModule = 'todo' | 'diet' | 'exercise' | 'water' | 'sleep' | 'period' | 'med' | 'expense' | 'custom';

export type DietMetricKey = 'kcal' | 'carb' | 'protein' | 'fat' | 'fiber' | 'sugar' | 'sodium' | 'caffeine';

export type LifeRecordThemeId =
    | 'mizuiro' | 'lilac' | 'sakura' | 'mint' | 'peach' | 'butter' | 'starlight' | 'ios' | 'parchment' | 'nocturne';

export interface MealPreset {
    id: string;
    name: string;
    mealSlot?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
    metrics?: Partial<Record<DietMetricKey, number>>;
}

export interface BarcodeFoodItem {
    barcode: string;
    name: string;
    brand?: string;
    basis: '100g' | 'serving';
    servingHint?: string;
    defaultAmount?: number;
    metrics: Partial<Record<DietMetricKey, number>>;
    source?: 'openfoodfacts' | 'ai_label' | 'manual';
    updatedAt: number;
}

export interface CustomLifeTracker {
    id: string;
    name: string;
    kind: 'check' | 'number' | 'choice';
    unit?: string;
    choices?: string[];
    showInOverview?: boolean;
    injectToChar?: boolean;
}

export interface WorkoutMove {
    id: string;
    name: string;
    durationSec: number;
    isRest?: boolean;
    cue?: string;
    tag?: string;
    thumbRef?: string;
    thumbRefs?: string[];
}

export interface WorkoutRoutine {
    id: string;
    title: string;
    totalDurationSec: number;
    sourceNote?: string;
    moves: WorkoutMove[];
    createdAt: number;
    updatedAt: number;
    lastCompletedAt?: number;
}

export interface LifeRecord {
    id: string;
    module: LifeRecordModule;
    kind: string;
    date: string;
    timestamp: number;
    payload: Record<string, any>;
    photoRef?: string;
    recordedBy: string;
    recordedByName?: string;
    reviewStatus: 'active' | 'confirmed' | 'rejected';
    pendingFeedback?: boolean;
    bankTxId?: string;
    note?: string;
    [key: string]: any;
}

export interface MedPlan {
    id: string;
    name: string;
    time: string;
    dosage?: string;
    note?: string;
    enabled: boolean;
    createdAt: number;
    planKind?: 'longterm' | 'course';
    intervalDays?: number;
    carryForward?: boolean;
    startDate?: string;
    endDate?: string;
    [key: string]: any;
}

export interface LifeRecordSettings {
    id: string;
    cycleLength?: number;
    periodLength?: number;
    hiddenModules?: LifeRecordModule[];
    exerciseWeeklyGoal?: number;
    exercisePlanNote?: string;
    dietVisibleMetrics?: DietMetricKey[];
    mealPresets?: MealPreset[];
    waterDailyGoalMl?: number;
    waterCupPresetsMl?: number[];
    sleepTargetBedtime?: string;
    uiTheme?: LifeRecordThemeId;
    overviewHeroModule?: 'todo' | 'water' | 'diet' | 'exercise' | 'sleep';
    barcodeFoodCache?: Record<string, BarcodeFoodItem>;
    customTrackers?: CustomLifeTracker[];
    [key: string]: any;
}

export type ContractPactKind = 'personal' | 'goal' | 'habit' | 'capsule' | 'appointment';

export interface ContractAppointment {
    charId: string;
    time: string;
    activity: string;
    timeZone: string;
}

export interface Task {
    id: string;
    title: string;
    supervisorId: string;
    tone: 'gentle' | 'strict' | 'tsundere';
    isCompleted: boolean;
    createdAt: number;
    createdBy?: 'user' | 'char';
    witnessMessageId?: number;
    proposedAppointment?: ContractAppointment;
    startDate?: string;
    timeSlot?: string;
    pactKind?: ContractPactKind;
    targetCount?: number;
    checkInDates?: string[];
    capsuleNote?: string;
    witnessNote?: string;
    witnessedAt?: number;
    deadline?: string;
    appointment?: ContractAppointment;
    completedAt?: number;
    [key: string]: any;
}

export interface Anniversary {
    id: string;
    title: string;
    date: string;
    charId: string;
    kind?: 'once' | 'annual' | 'elapsed';
    appointment?: ContractAppointment;
    proposedAppointment?: ContractAppointment;
    aiThought?: string;
    lastThoughtGeneratedAt?: number;
    thoughtMessageId?: number;
    coverImage?: string;
    [key: string]: any;
}

export interface BankTransaction {
    id: string;
    type?: 'expense' | 'income';
    amount: number;
    category: string;
    note: string;
    timestamp: number;
    dateStr: string;
    [key: string]: any;
}

export interface APIConfig {
    id?: string;
    name?: string;
    provider?: string;
    apiType?: 'openai' | 'anthropic';
    baseUrl: string;
    apiKey: string;
    model?: string;
    defaultModel?: string;
    enableImageRecognition?: boolean;
    visionApi?: any;
    [key: string]: any;
}

export interface CharacterProfile {
    id: string;
    name: string;
    avatar?: string;
    lifeRecordEnabled?: boolean;
    lifeRecordTodoEnabled?: boolean;
    lifeRecordDietEnabled?: boolean;
    lifeRecordExerciseEnabled?: boolean;
    lifeRecordWaterEnabled?: boolean;
    lifeRecordSleepEnabled?: boolean;
    lifeRecordPeriodEnabled?: boolean;
    lifeRecordMedEnabled?: boolean;
    lifeRecordExpenseEnabled?: boolean;
    lifeRecordCustomEnabled?: boolean;
    [key: string]: any;
}

export interface Message {
    id: string;
    charId?: string;
    role?: string;
    type?: string;
    content?: string;
    metadata?: Record<string, any>;
    [key: string]: any;
}
