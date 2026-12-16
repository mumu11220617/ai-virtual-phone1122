export interface HealthConnectStage { type: string; start: number; end: number }
export interface HealthConnectDay {
    date: string;
    stages?: HealthConnectStage[];
    steps?: number;
    activeKcal?: number;
    exerciseMinutes?: number;
    sleepDurationMin?: number;
    sleepAt?: string;
    wakeAt?: string;
    sleepStages?: HealthConnectStage[];
}
export function isHealthConnectSupported(): boolean { return false; }
export async function readHealthConnectDay(_dateKey: string): Promise<any> { return null; }
