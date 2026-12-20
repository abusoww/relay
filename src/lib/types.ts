export type DepartmentType = 'faculty' | 'admin_unit' | 'guard';

export interface DepartmentRecord {
  id: string;
  type: DepartmentType;
  name_az: string;
  name_en: string;
  existing_system: string;
  scope_json: string;
  scope?: string[];
  category_label_az?: string;
}

export type DocFolder = 'inbox' | 'sent' | 'quarantine' | 'spam' | 'archive';

export type DocStatus =
  | 'pending_review'
  | 'quarantined'
  | 'spam'
  | 'needs_manual_review'
  | 'sent_to_azdoc'
  | 'in_progress'
  | 'completed';

export type SlaTier =
  | 'IMMEDIATE_24H'
  | 'FORWARDING_3D'
  | 'STANDARD_STATUTORY'
  | 'ETHICS_INVESTIGATION_20D'
  | 'EXTENDED_INVESTIGATION';

export type ExecutionType =
  | 'Cavab hazırlanmalı'
  | 'İcra üçün'
  | 'Məlumat üçün'
  | 'Viza üçün';

export type SignatureStatus =
  | 'sima_valid'
  | 'asan_valid'
  | 'digital_valid'
  | 'handwritten_detected'
  | 'sig_tampered_or_partial'
  | 'none_detected';

export type AiProviderTier =
  | 'tier0_cache'
  | 'tier1_gemini'
  | 'tier2_cloudflare'
  | 'tier3_offline'
  | 'local_ollama'
  | 'blocked_m216'
  | 'quarantined';

export type FraudRiskLevel = 'none' | 'medium' | 'high' | 'critical';

export interface FraudFlag {
  code: 'SIG_TAMPERED' | 'SPOOFED_SENDER' | 'PROMPT_INJECTION' | 'FIN_IDENTITY_MISMATCH';
  severity: 'high' | 'critical';
  title_az: string;
  detail_az: string;
  evidence_az: string;
}

export interface SummaryBrief {
  headline_az: string;
  who_az: string;
  what_az: string;
  when_az: string;
  action_az: string;
}

export interface AttachmentFileMeta {
  index: number;
  filename: string;
  mime_type: string;
  size_bytes: number;
  stored_path?: string;
}

export interface DocumentRow {
  id: string;
  reg_number: string | null;
  subject_title: string;
  original_filename: string;
  stored_file_path: string;
  preview_image_path: string | null;
  mime_type: string;
  source_channel: 'web_upload' | 'mobile_scan' | 'api_upload' | 'email_inbound' | 'seed';
  processing_channel: 'A' | 'B';
  file_sha256: string;
  file_size_bytes?: number;
  page_count: number;
  attachments_json: string;
  attachment_files_json?: string;

  extracted_text_original: string;
  extracted_text_masked: string;
  last_ai_payload_json: string | null;

  folder: DocFolder;
  status: DocStatus;

  ai_provider_tier: AiProviderTier;
  ai_model_used: string;
  ai_latency_ms: number;
  ai_suggested_unit_id: string;
  ai_secondary_unit_id: string | null;
  ai_confidence: number;
  evidence_quotes_json: string;
  reason_az: string;
  summary_az: string;
  summary_brief_json?: string | null;

  final_unit_id: string;
  co_executors_json: string;
  sla_tier: SlaTier;
  sla_working_days: number;
  sla_law_article: string;
  due_date_iso: string;
  execution_type: ExecutionType;
  controlled: number;
  derkenar_az: string;

  signature_status: SignatureStatus;
  signature_issuer: string | null;
  signature_is_test_ca: number;
  pii_count: number;
  special_category_m216: number;
  m713_conflict_lock: number;
  m713_blocked_unit_id: string | null;
  confidential: number;
  injection_detected: number;
  injection_reason: string | null;
  quarantine_released: number;
  duplicate_of_doc_id: string | null;
  repeat_appeal_of_doc_id: string | null;
  operator_override: number;
  auto_routed?: number;
  fraud_risk_level: FraudRiskLevel;
  fraud_flags_json: string;

  created_at: string;
  updated_at: string;
}

export interface DocumentSummary extends DocumentRow {
  final_unit_name_az: string;
  ai_suggested_unit_name_az: string;
  ai_secondary_unit_name_az: string | null;
  m713_blocked_unit_name_az: string | null;
  evidence_quotes: string[];
  co_executors: string[];
  attachments: string[];
  attachment_files: AttachmentFileMeta[];
  file_size_bytes: number;
  auto_routed: number;
  fraud_flags: FraudFlag[];
  summary_brief: SummaryBrief;
}

export interface PiiVaultItem {
  token: string;
  nonced_token: string;
  category: 'AD' | 'FIN' | 'SV' | 'TEL' | 'EMAIL' | 'BANK' | 'DOGUM' | 'UNVAN';
  raw_value: string;
}

export interface AzdocInboxRow {
  id: number;
  doc_id: string;
  reg_number: string;
  unit_id: string;
  co_executors_json: string;
  derkenar_az: string;
  sla_law_article: string;
  due_date_iso: string;
  controlled: number;
  status: 'new' | 'in_progress' | 'completed';
  delivered_at: string;
  updated_at: string;
}

export interface AuditLogRow {
  id: number;
  created_at: string;
  actor: string;
  action: string;
  doc_id: string | null;
  ai_unit: string | null;
  final_unit: string | null;
  operator_override: number;
  details_json: string;
  prev_hash: string;
  row_hash: string;
}

export interface RoutingMemoryRow {
  id: number;
  masked_summary: string;
  ai_unit_id: string;
  final_unit_id: string;
  sla_tier: SlaTier;
  created_at: string;
}

export interface AppSettingsMap {
  auto_route_enabled: string;
  auto_route_enabled_at?: string;
  auto_route_min_confidence?: string;
  auto_route_require_signature?: string;
  auto_advance_enabled: string;
  strict_onprem_scans: string;
  shortcuts_enabled: string;
  offline_simulation: string;
  bdu_onprem_url: string;
  azdoc_mode: string;
  azdoc_live_url: string;
  azdoc_live_key: string;
  active_clerk_name: string;
  active_clerk_role: string;
  scan_qr_nonce: string;
  memory_ver: string;
  last_reg_seq: string;
  archive_after_days?: string;
  db_initialized?: string;
}

export interface AiRoutingOutput {
  is_bdu_relevant: boolean;
  unit_id: string;
  secondary_unit_id: string | null;
  co_executors: string[];
  sla_tier: SlaTier;
  law_article: string;
  confidence: number;
  evidence_quotes_az: string[];
  subject_title_az: string;
  summary_az: string;
  summary_who_az?: string;
  summary_what_az?: string;
  summary_when_az?: string;
  summary_action_az?: string;
  derkenar_az: string;
  handwritten_signature_detected: boolean;
  transcribed_text: string;
  injection_suspected: boolean;
  special_category_health_detected: boolean;
  reason_az: string;
}
