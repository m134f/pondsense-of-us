export type WaterParams = {
  ph: number;
  temperature: number;
  dissolvedOxygen: number;
  turbidity: number;
};

export type FishSpecies = {
  id: string;
  name: string;
  scientificName: string;
  category: string;
  marketValue: "High" | "Medium";
  harvestTime: string;
  description: string;
  guide: string;
  ranges: {
    ph: [number, number];
    temperature: [number, number];
    dissolvedOxygen: [number, number];
    turbidity: [number, number];
  };
};

export type FishScore = {
  fish: FishSpecies;
  score: number;
  confidence: "High" | "Medium" | "Low";
  breakdown: Record<keyof WaterParams, number>;
};

export type AlertLevel = "safe" | "warning" | "critical";

export type AlertItem = {
  level: AlertLevel;
  title: string;
  message: string;
  actions: string[];
};

export type SessionRecord = { [K in keyof WaterParams]: number | null } & {
  syncedAt?: string;
  inputMode?: 'manual' | 'sensor';
  turbidityEstimated?: boolean;
  turbidityVoltage?: number | null;
  turbidityRaw?: number | null;
  id: string;
  timestamp: string;
  recordedAt?: string;
  bestFish: string;
  score: number | null;
};
