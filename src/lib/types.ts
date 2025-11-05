export interface CaregiverStaging {
  franchisor_id?: string;
  agency_id?: string;
  subdomain?: string;
  profile_id?: string;
  caregiver_id: string;
  external_id?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone_number?: string;
  gender?: string;
  applicant?: boolean;
  birthday_date?: Date;
  onboarding_date?: Date;
  location_name?: string;
  locations_id?: string;
  applicant_status?: string;
  status?: string;
  created_at?: Date;
  updated_at?: Date;
}

export interface VisitStaging {
  franchisor_id?: string;
  agency_id?: string;
  carelog_id: string;
  caregiver_id: string;
  parent_id?: string;
  start_datetime?: Date;
  end_datetime?: Date;
  clock_in_actual_datetime?: Date;
  clock_out_actual_datetime?: Date;
  clock_in_method?: number;
  clock_out_method?: number;
  status?: number;
  split?: boolean;
  documentation?: string;
  general_comment_char_count?: number;
  created_at?: Date;
  updated_at?: Date;
}

export interface CaregiverWarehouse {
  id: number;
  franchisor_id?: string;
  agency_id?: string;
  profile_id?: string;
  caregiver_id: string;
  external_id?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone_number?: string;
  gender?: string;
  applicant?: boolean;
  birthday_date?: Date;
  onboarding_date?: Date;
  location_name?: string;
  locations_id?: string;
  applicant_status?: string;
  status?: string;
  source_hash: string;
  created_at: Date;
  updated_at: Date;
}

export interface VisitWarehouse {
  id: number;
  franchisor_id?: string;
  agency_id?: string;
  carelog_id: string;
  caregiver_id: string;
  parent_id?: string;
  start_datetime?: Date;
  end_datetime?: Date;
  clock_in_actual_datetime?: Date;
  clock_out_actual_datetime?: Date;
  clock_in_method?: number;
  clock_out_method?: number;
  status?: number;
  split: boolean;
  documentation?: string;
  general_comment_char_count?: number;
  duration_minutes?: number;
  is_late_start: boolean;
  is_missing_clock_out: boolean;
  is_no_show: boolean;
  is_inferred: boolean;
  source_hash: string;
  created_at: Date;
  updated_at: Date;
}

export interface CaregiverDailyHours {
  id: number;
  caregiver_id: string;
  date: Date;
  total_minutes: number;
  total_hours: number;
  visit_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface AnomalyLog {
  id: number;
  entity_type: 'caregiver' | 'visit';
  entity_id: string;
  field_name?: string;
  issue_type: string;
  details: Record<string, any>;
  severity: 'warning' | 'error';
  created_at: Date;
}

export interface FreshnessMetadata {
  id: number;
  source_name: string;
  last_ingested_at?: Date;
  last_transformed_at?: Date;
  source_max_timestamp?: Date;
  ingestion_lag_minutes?: number;
  transform_lag_minutes?: number;
  freshness_status: 'fresh' | 'stale' | 'critical';
  created_at: Date;
  updated_at: Date;
}

export enum FreshnessStatus {
  FRESH = 'fresh',
  STALE = 'stale',
  CRITICAL = 'critical'
}

