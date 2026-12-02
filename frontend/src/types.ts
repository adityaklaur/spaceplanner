export interface Elements {
  norad_id: number;
  intl_designator: string;
  regime: "LEO" | "MEO" | "GEO" | "HEO";
  inclination_deg: number;
  eccentricity: number;
  raan_deg: number;
  arg_perigee_deg: number;
  mean_anomaly_deg: number;
  mean_motion_rev_day: number;
  period_min: number;
  semi_major_axis_km: number;
  apogee_km: number;
  perigee_km: number;
  bstar: number;
  tle_epoch: string;
  tle_age_days: number;
  mean_speed_km_s: number | null;
}

export interface Track {
  /** flattened TEME x,y,z (km) per display sample */
  teme: (number | null)[];
  lat: (number | null)[];
  lon: (number | null)[];
  alt_km: (number | null)[];
  speed_km_s: (number | null)[];
}

export interface Satellite {
  index: number;
  name: string;
  tle: [string, string];
  status: "ok" | "partial" | "error";
  error?: string;
  elements?: Elements;
  track?: Track;
}

export interface Pair {
  a: number;
  b: number;
  sat1: string;
  sat2: string;
  miss_distance_km: number;
  coarse_distance_km: number;
  time_to_closest_s: number;
  tca: string;
  relative_speed_km_s: number;
  risk_score: number;
  risk_level: "LOW" | "MODERATE" | "HIGH" | "CRITICAL";
  co_located: boolean;
  flagged: boolean;
  range_km?: (number | null)[];
  priority?: "P1" | "P2" | "P3" | "P4";
  decision?: "ESCALATE" | "PREPARE" | "MONITOR" | "WATCH";
  decision_rationale?: string;
  recommendation?: string;
  estimated_delta_v_m_s?: number;
  target_miss_distance_km?: number;
  maneuver_guidance?: string;
}

export interface Scenario {
  source: string;
  epoch: string;
  epoch_jd: number;
  hours: number;
  threshold_km: number;
  screen_step_s: number;
  refine_step_s: number;
  times_s: number[];
  satellites: Satellite[];
  pairs: Pair[];
  alerts: Pair[];
  warnings: string[];
  summary: {
    satellites: number;
    tracked: number;
    pairs: number;
    flagged: number;
    co_located: number;
    status: "ALERT" | "CLEAR";
    closest: { sat1: string; sat2: string; miss_distance_km: number; co_located: boolean } | null;
  };
}

export interface Meta {
  default_group: string;
  groups: { id: string; label: string }[];
  offline: boolean;
  limits: {
    satellites: { min: number; max: number; default: number };
    hours: { min: number; max: number; default: number };
    threshold_km: { min: number; max: number; default: number };
  };
  disclaimer: string;
}

export interface Query {
  group: string;
  satellites: number;
  hours: number;
  threshold: number;
  /** when set, POST these TLEs instead of fetching a group */
  tleText?: string;
}
