// Types mirroring the Rust core (serde camelCase).
export type Loader = "vanilla" | "fabric" | "quilt" | "forge" | "neoforge";

export interface AppError { kind: string; message: string }

export interface JavaSettings {
  path: string | null; minMemoryMb: number | null; maxMemoryMb: number | null;
  jvmArgs: string; gameArgs: string; env: Record<string, string>; wrapper: string;
}
export interface Instance {
  id: string; name: string; icon: string; minecraft: string; loader: Loader; loaderVersion: string | null;
  versionId: string | null; group: string; tags: string[]; favorite: boolean; archived: boolean;
  createdAt: number; lastPlayed: number | null; java: JavaSettings;
  window: { width: number | null; height: number | null; fullscreen: boolean };
  performanceProfile: string | null;
  modpack: { source: string; projectId: string; versionId: string; name: string; versionName: string } | null;
  backups: { beforeLaunch: boolean; beforeUpdates: boolean; intervalHours: number; retention: number; includeWorlds: boolean };
  notes: string; playtimeSecs: number;
}
export interface Settings {
  language: string; msaClientId: string; maxConcurrentDownloads: number; defaultMemoryMb: number; defaultJvmArgs: string;
  javaAutoDownload: boolean; showSnapshots: boolean; showHistorical: boolean; afterLaunch: "keep" | "minimize" | "close";
  backupBeforeUpdates: boolean; backupRetention: number; notifications: Record<string, boolean>; launchWithGamemode: boolean;
  communityIndexUrl: string; defaultWidth: number; defaultHeight: number; checkLauncherUpdates: boolean;
}
export interface AppInfo {
  version: string; dataDir: string; os: string; arch: string; schemaVersion: number; secretBackend: string;
  curseforgeEnabled: boolean; modrinthTokenSet: boolean; msaConfigured: boolean; platformOs: string;
  /** How this copy was installed (appimage, deb, rpm, nsis, msi, app), when it can update itself. */
  installer: string | null; selfUpdateBlocked: SelfUpdateBlock | null; edition: "full" | "lite";
}
export interface ManifestVersion { id: string; type: string; url: string; time: string; releaseTime: string }
export interface VersionManifest { latest: { release: string; snapshot: string }; versions: ManifestVersion[] }
export interface LoaderVersion { version: string; stable: boolean; recommended: boolean }
export interface InstalledVersionInfo { id: string; inheritsFrom: string | null; kind: string; sizeBytes: number }

export interface FileFailure { url: string; file: string; error: string }
export interface Job {
  id: string; title: string; source: string; state: "queued" | "running" | "completed" | "failed" | "cancelled";
  filesTotal: number; filesDone: number; filesSkipped: number; filesFailed: number; bytesTotal: number; bytesDone: number;
  speedBps: number; etaSecs: number | null; startedAt: number; finishedAt: number | null; error: string | null;
  failures: FileFailure[]; current: string | null; retryable: boolean;
}
export interface Notification {
  id: string; kind: string; level: "info" | "success" | "warning" | "error"; title: string; body: string;
  createdAt: number; read: boolean; link: string | null;
}
export type VesperEvent =
  | ({ type: "job" } & Job)
  | { type: "gameLog"; instanceId: string; lines: string[] }
  | { type: "gameState"; instanceId: string; state: string; exitCode: number | null; crashId: string | null }
  | ({ type: "notification" } & Notification)
  | { type: "instancesChanged"; id: string | null }
  | { type: "accountsChanged" }
  | { type: "automationRan"; automationId: string; ok: boolean; message: string };

export interface RunningInfo { instanceId: string; pid: number | null; startedAt: number }
export interface LaunchResult { instanceId: string; pid: number | null; demo: boolean; java: string; commandPreview: string }

export interface Hit {
  source: string; id: string; slug: string; title: string; description: string; author: string; iconUrl: string | null;
  downloads: number; follows: number; updated: string; categories: string[]; gameVersions: string[]; kind: string; license: string; banner: string | null;
}
export interface SearchResult { hits: Hit[]; total: number; offset: number }
export interface ProjectDetail {
  source: string; id: string; slug: string; title: string; description: string; body: string; bodyFormat: "markdown" | "html";
  iconUrl: string | null; downloads: number; follows: number; categories: string[]; gameVersions: string[]; loaders: string[];
  gallery: { url: string; title: string | null; description: string | null }[]; license: string | null;
  links: { label: string; url: string }[]; authors: string[]; updated: string; published: string; kind: string; clientSide: string; serverSide: string;
}
export interface VersionFileInfo { url: string | null; filename: string; sha1: string | null; size: number; primary: boolean }
export interface ContentVersion {
  source: string; id: string; projectId: string; name: string; versionNumber: string; changelog: string; date: string; downloads: number;
  loaders: string[]; gameVersions: string[]; channel: string; files: VersionFileInfo[];
  dependencies: { projectId: string | null; versionId: string | null; kind: string }[];
}
export interface IndexEntry { source: string; projectId: string; versionId: string; title: string; versionNumber: string; iconUrl: string | null; installedAt: number; sha1: string | null }
export interface ModMeta {
  id: string; name: string; version: string; loader: string; description: string; authors: string[];
  deps: { id: string; range: string; kind: string }[]; provides: string[]; icon: string | null; mixins: string[]; environment: string;
}
export interface ContentEntry {
  kind: string; fileName: string; relPath: string; enabled: boolean; size: number; modified: number; title: string; version: string;
  description: string; authors: string[]; link: IndexEntry | null; meta: ModMeta | null; sha1: string | null;
}
export interface PlanItem {
  source: string; projectId: string; versionId: string; title: string; iconUrl: string | null; versionNumber: string; fileName: string;
  url: string | null; sha1: string | null; size: number; folder: string; reason: string; replaces: string | null;
}
export interface Plan { instanceId: string; items: PlanItem[]; warnings: string[]; skipped: string[] }
export interface UpdateInfo { relPath: string; title: string; iconUrl: string | null; currentVersion: string; latest: ContentVersion }
export interface ModProfile { name: string; enabled: string[]; createdAt: number }
export interface CollectionItem { source: string; projectId: string; title: string; iconUrl: string | null; kind: string }
export interface Collection { id: string; name: string; description: string; items: CollectionItem[]; createdAt: number }

export interface Fix { label: string; action: "disable" | "enable" | "install" | "open" | "settings"; target: string }
export interface Issue { severity: "error" | "warning" | "info"; category: string; title: string; explanation: string; files: string[]; fixes: Fix[] }
export interface AnalyzerReport { instanceId: string; modCount: number; enabledCount: number; issues: Issue[]; generatedAt: number }

export interface SnapshotInfo { id: string; instanceId: string; label: string; kind: string; createdAt: number; size: number; fileCount: number; includeWorlds: boolean }
export interface SnapshotDiff { added: string[]; removed: string[]; modified: string[] }

export interface JavaInstall { path: string; home: string; version: string; major: number; vendor: string; arch: string; managed: boolean; source: string }
export interface PerfProfile { id: string; name: string; description: string; memoryMb: number; jvmArgs: string[] }
export interface Recommendation { severity: string; title: string; explanation: string; change: string | null }
export interface Assessment {
  totalMemoryMb: number; cpuThreads: number; allocatedMb: number; modCount: number; recommendedMb: number; recommendedProfile: string; recommendations: Recommendation[];
}
export interface SystemInfo {
  os: string; osVersion: string; kernel: string; arch: string; cpuBrand: string; cpuCores: number; cpuThreads: number; totalMemoryMb: number; gpus: string[]; session: string;
}
export interface Metrics {
  cpuPercent: number; perCore: number[]; usedMemoryMb: number; totalMemoryMb: number; swapUsedMb: number; temperatures: [string, number][];
  gpuBusyPercent: number | null; gpuMemoryUsedMb: number | null; processes: { pid: number; cpuPercent: number; memoryMb: number }[];
  disks: { mount: string; total: number; available: number; fs: string }[];
}

export interface Account { uuid: string; name: string; skinUrl: string | null; capeUrl: string | null; ownsGame: boolean; addedAt: number; lastUsed: number | null; active: boolean; accessExpiresAt: number; kind: "msa" | "offline" }
export interface DeviceCodeInfo { flowId: string; userCode: string; verificationUri: string; expiresIn: number; message: string }
export interface AuthCheck { name: string; ok: boolean; detail: string }

export interface Finding { id: string; title: string; whatHappened: string; cause: string; suspects: string[]; confidence: "high" | "medium" | "low"; fixes: string[]; evidence: string[] }
export interface CrashSummary { id: string; instanceId: string; createdAt: number; exitCode: number | null; summary: string; confidence: string }
export interface CrashReport extends CrashSummary {
  findings: Finding[]; suspects: string[]; files: { path: string; kind: string }[]; exception: string | null; description: string | null;
  environment: [string, string][]; logExcerpt: string[];
}
export interface CrashComparison { sameCause: boolean; commonFindings: string[]; onlyA: string[]; onlyB: string[]; commonSuspects: string[]; sameException: boolean }

export interface WorldInfo {
  folder: string; name: string; version: string | null; lastPlayed: number | null; gameMode: string | null; hardcore: boolean; cheats: boolean;
  size: number; icon: string | null; playtimeSecs: number | null; dataVersion: number | null; seed: number | null;
}
export interface WorldBackup { file: string; folder: string; createdAt: number; size: number }

export interface ServerStatus {
  online: boolean; latencyMs: number | null; version: string | null; protocol: number | null; playersOnline: number | null; playersMax: number | null;
  playerSample: string[]; motd: string; favicon: string | null; modded: string | null; error: string | null; checkedAt: number;
}
export interface Server {
  id: string; name: string; address: string; collection: string; notes: string; tags: string[]; favorite: boolean; createdAt: number;
  lastJoined: number | null; lastStatus: ServerStatus | null; icon: string | null;
}
export interface DatServer { name: string; ip: string; icon: string | null; hidden: boolean }
export interface HistoryPoint { checkedAt: number; online: boolean; players: number | null; latencyMs: number | null }

export interface NewsItem { id: string; kind: string; title: string; category: string; date: string; text: string; image: string | null; link: string | null; contentPath: string | null; version: string | null }

export interface AutomationAction { kind: string; params: Record<string, string> }
export interface AutomationCondition { kind: string; value: string; negate: boolean }
export interface Automation {
  id: string; name: string; enabled: boolean; trigger: { kind: string; intervalMinutes: number | null };
  conditions: AutomationCondition[]; actions: AutomationAction[]; createdAt: number; lastRunAt: number | null;
}
export interface AutomationRun { automationId: string; ranAt: number; trigger: string; ok: boolean; message: string }
export interface CleanupScan { items: { id: string; label: string; path: string; bytes: number }[]; totalBytes: number }

export interface PlayStats { totalSecs: number; sessions: number; crashes: number; perDay: [string, number][]; perInstance: [string, number][] }
export interface InstanceDiff { fields: [string, string, string][]; onlyA: string[]; onlyB: string[]; differentVersions: [string, string, string][] }
export interface FileEntry { name: string; rel: string; isDir: boolean; size: number; modified: number }
export interface Screenshot { rel: string; path: string; size: number; modified: number }
export interface PlayerProfile { uuid: string; name: string; skinUrl: string | null; capeUrl: string | null; slim: boolean }
export interface PackReport {
  name: string; packFormat: number | null; supported: string | null; expectedFormat: number | null; description: string; hasIcon: boolean;
  namespaces: string[]; counts: Record<string, number>; errors: string[]; warnings: string[];
}
export interface VersionComparison { a: string; b: string; fields: [string, string, string][]; librariesAdded: string[]; librariesRemoved: string[]; librariesChanged: [string, string, string][] }
export interface SizeReport { total: number; folders: [string, number][]; largest: [string, number][] }

export interface StudioRelease { version: string; changelog: string; createdAt: number; file: string; manifest: Record<string, string>; publishedVersionId: string | null }
export interface StudioProject {
  name: string; summary: string; description: string; author: string; version: string; include: string[]; modrinthProjectId: string; icon: string | null; releases: StudioRelease[];
}
export interface ReleaseDiff { added: string[]; removed: string[]; changed: string[] }
export interface PackUpdateResult { added: number; removed: number; keptUserFiles: number; versionName: string }

export type SelfUpdateBlock = "unsupportedInstall" | "translocated" | "noPackage";
/** What the signed update manifest offers this installation. */
export interface UpdateReadiness { version: string | null; installer: string | null; blocked: SelfUpdateBlock | null }
export type UpdateProgress =
  | { phase: "downloading"; downloaded: number; total: number | null }
  | { phase: "installing" }
  | { phase: "restarting" }
  | { phase: "failed"; message: string };
export interface LauncherUpdate { current: string; latest: string | null; newer: boolean; url: string; notes: string; publishedAt: string | null; assets: { name: string; url: string; size: number }[]; checkedAt: number }
export interface ExternalInstance { launcher: string; name: string; minecraft: string; loader: Loader; loaderVersion: string | null; gameDir: string; profile: string | null; mods: number; worlds: number; notes: string[] }
export interface ExtContribution { id: string; title: string; entry: string; height: number | null }
export interface ExtManifest { id: string; name: string; version: string; apiVersion: number; author: string; description: string; permissions: string[]; widgets: ExtContribution[]; pages: ExtContribution[] }
export interface ExtInstalled { manifest: ExtManifest; enabled: boolean; size: number }
