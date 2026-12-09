export interface ThemeChoice {
  id: string;
  label: string;
  hint: string;
  icon: string;
}

export interface SettingsSectionMeta {
  id: string;
  label: string;
  icon: string;
}

export interface SettingsDefaultsData {
  effort: string;
  verify: boolean;
  autoApprove: boolean;
}

export interface SettingsData {
  version: number;
  defaults: SettingsDefaultsData;
  badge: boolean;
}

export interface ModelRecord {
  id: string;
  label: string;
  provider: string;
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
}

export interface ModelsState {
  models: ModelRecord[];
  roles: Record<string, string | null>;
  source: string;
}

export interface VendorModelInfo {
  label?: string;
  model: string;
  priced?: boolean;
}

export interface VendorRecord {
  id: string;
  label: string;
  hint: string;
  envKey: string;
  connected: boolean;
  models: VendorModelInfo[];
}

export interface PricingEntry {
  vendor?: string;
  vendorLabel?: string;
  model: string;
  inputPer1M?: number;
  outputPer1M?: number;
}

export interface ParsedPricingPayload {
  error?: string;
  override: boolean;
  refreshedAt?: string;
  entries: PricingEntry[];
}

export interface McpCatalogItem {
  id: string;
  title: string;
  description: string;
  kind: "mcp" | "skill";
  availability: "ready" | "missing";
  repo: string;
  notes: string;
  serverName: string;
}

export interface McpCustomItem {
  id: string;
  title: string;
  repo: string;
  url: string;
  kind: "mcp" | "skill";
  notes: string;
}

export interface McpSkillItem {
  id: string;
  kind: "skill";
  enabled: boolean;
}

export interface McpServerItem {
  name?: string;
  command?: string;
  url?: string;
  enabled?: boolean;
}

export interface McpParsedPayload {
  path: string;
  enabled: boolean;
  writesArmed: boolean;
  servers: McpServerItem[];
  catalog: McpCatalogItem[];
  custom: McpCustomItem[];
  skills: McpSkillItem[];
  installedCatalogIds: string[];
  skillInstall: { available: boolean; reason: string };
}

export interface PackItem {
  name: string;
  description?: string;
}

export interface ParsedPacksPayload {
  root?: string;
  drafts: PackItem[];
  installed: PackItem[];
}

export interface ShortcutRow {
  keys: string;
  desc: string;
}

export interface HarnessSnapshot {
  version?: string;
  workdir?: string;
  effortLevels?: string[];
}

export interface ReadingModeCopy {
  groupLabel: string;
  full: { label: string; hint: string };
  focus: { label: string; hint: string };
}

export interface SettingsHost {
  getTheme?: () => string;
  onSelectTheme?: (theme: string) => void;
  getHarnessSnapshot?: () => HarnessSnapshot | null;
  onApplyComposerDefaults?: (patch: Partial<SettingsDefaultsData>) => void;
  onReplayOnboarding?: () => void;
  onOpenSettings?: () => void;
  onCloseSettings?: () => void;
  onModelsSaved?: () => void;
  onPacksChanged?: () => void;
  onReadingModeChange?: (mode: string) => void;
  onAnnounce?: (msg: string) => void;
  fetchUsage?: () => Promise<unknown>;
  nowUsage?: () => number;
}

export interface UsagePanelHandle {
  refresh: () => Promise<void> | void;
}

export interface SettingsLogic {
  THEME_CHOICES: ThemeChoice[];
  SETTINGS_SECTIONS: SettingsSectionMeta[];
  LEGACY_AUTO_APPROVE_KEY: string;
  FALLBACK_VERSION: string;
  PROJECT_NAME: string;
  MODELS_API_URL: string;
  MODELS_TEST_API_URL: string;
  VENDORS_API_URL: string;
  PRICING_API_URL: string;
  PRICING_REFRESH_API_URL: string;
  PACKS_API_URL: string;
  MCP_API_URL: string;
  MCP_INSTALL_API_URL: string;
  MCP_UNINSTALL_API_URL: string;
  MCP_SKILLS_API_URL: string;
  MCP_MARKET_HEADER: string;
  MODEL_PROVIDER_CHOICES: Array<{ id: string; label: string }>;
  MODEL_NAME_SUGGESTIONS: Record<string, string[]>;
  MODEL_ROLE_META: Array<{ key: string; label: string; hint: string }>;
  EFFORT_LABELS?: Record<string, string>;
  READING_MODE_COPY: ReadingModeCopy;
  loadSettings: (storage: Storage | null) => SettingsData;
  saveSettings: (storage: Storage | null, settings: SettingsData) => void;
  updateSettings: (
    current: SettingsData,
    patch: { defaults?: Partial<SettingsDefaultsData>; badge?: boolean },
  ) => SettingsData;
  isValidEffort: (effort: string, levels: string[]) => boolean;
  badgeEnabled: (settings: SettingsData) => boolean;
  permissionStateLabel: (perm: string | null) => string;
  shortcutRows: () => ShortcutRow[];
  parseModelsPayload: (raw: unknown) => ModelsState | null;
  parseVendorsPayload: (raw: unknown) => VendorRecord[];
  parsePricingPayload: (raw: unknown) => ParsedPricingPayload;
  parsePacksPayload: (raw: unknown) => ParsedPacksPayload | null;
  parseMcpSettingsPayload: (raw: unknown) => McpParsedPayload | null;
  validateModelDraft: (draft: { label?: string; provider: string; model: string; baseUrl: string }) => string[];
  newModelId: () => string;
  buildModelsPutBody: (
    models: ModelRecord[],
    roles: Record<string, string | null>,
    pendingApiKeys: Map<string, string>,
  ) => unknown;
  applyModelDelete: (
    models: ModelRecord[],
    roles: Record<string, string | null>,
    id: string,
  ) => { models: ModelRecord[]; roles: Record<string, string | null>; error?: string; warnings?: string[] };
  roleOptionsFor: (roleKey: string, models: ModelRecord[]) => Array<{ value: string; label: string }>;
  roleCurrentLabel: (roleKey: string, models: ModelRecord[], roles: Record<string, string | null>) => string;
  modelsSourceLabel: (source: string) => string;
  filterMcpMarketItems: (items: McpCatalogItem[], query: string) => McpCatalogItem[];
  mcpMarketKindLabel: (item: { kind?: string; availability?: string }) => string;
  mcpOneLine: (text: string) => string;
  humanizeHttpFailure: (status: number, fallback: string) => string;
  persistPromptChoice: (storage: Storage | null, choice: string) => void;
  readReadingMode: (storage: Storage | null) => string;
  writeReadingMode: (storage: Storage | null, mode: string) => string;
  attachUsagePanel?: (
    container: HTMLElement,
    opts: { fetchUsage: () => Promise<unknown>; now?: () => number; idPrefix: string },
  ) => UsagePanelHandle;
}

export interface SettingsStoreState {
  open: boolean;
  focusSectionId: string | null;
  revision: number;
  settings: SettingsData;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SettingsEnv {
  doc?: Document;
  win?: Window;
  storage?: Storage | null;
  Notification?: typeof Notification | null;
  fetchImpl?: FetchLike | null;
}
