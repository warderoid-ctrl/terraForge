import { contextBridge, ipcRenderer } from "electron";
import type {
  TerraForgeAPI,
  AppConfig,
  MachineConfig,
  MachineStatus,
  RemoteFile,
  BackgroundTask,
  RendererPluginScan,
  RendererPluginExampleInstall,
  PluginRenderResult,
  CameraFeedStatus,
  TimelapseList,
} from "../types";

// ─── Utility: create a typed IPC invoker ─────────────────────────────────────

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>;
}

// ─── FluidNC API ─────────────────────────────────────────────────────────────

const fluidnc: TerraForgeAPI["fluidnc"] = {
  sendCommand: (cmd) => invoke<string>("fluidnc:sendCommand", cmd),
  listFiles: (path) => invoke<RemoteFile[]>("fluidnc:listFiles", path),
  listSDFiles: (path) => invoke<RemoteFile[]>("fluidnc:listSDFiles", path),
  uploadFile: (taskId, localPath, remotePath) =>
    invoke<void>("fluidnc:uploadFile", taskId, localPath, remotePath),
  downloadFile: (taskId, remotePath, localPath, filesystem?) =>
    invoke<void>(
      "fluidnc:downloadFile",
      taskId,
      remotePath,
      localPath,
      filesystem,
    ),
  fetchFileText: (remotePath, filesystem?) =>
    invoke<string>("fluidnc:fetchFileText", remotePath, filesystem),
  deleteFile: (remotePath, source?) =>
    invoke<void>("fluidnc:deleteFile", remotePath, source),
  createSdFolder: (folderPath) =>
    invoke<void>("fluidnc:createSdFolder", folderPath),
  deleteSdFolder: (folderPath) =>
    invoke<void>("fluidnc:deleteSdFolder", folderPath),
  runFile: (remotePath, filesystem) =>
    invoke<void>("fluidnc:runFile", remotePath, filesystem),
  uploadGcode: (taskId, content, remotePath) =>
    invoke<void>("fluidnc:uploadGcode", taskId, content, remotePath),
  pauseJob: () => invoke<void>("fluidnc:pauseJob"),
  resumeJob: () => invoke<void>("fluidnc:resumeJob"),
  abortJob: () => invoke<void>("fluidnc:abortJob"),
  connectWebSocket: (host, port, wsPort) =>
    invoke<void>("fluidnc:connectWebSocket", host, port, wsPort),
  disconnectWebSocket: () => invoke<void>("fluidnc:disconnectWebSocket"),

  onStatusUpdate: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      status: MachineStatus,
    ) => cb(status);
    ipcRenderer.on("fluidnc:status", listener);
    return () => ipcRenderer.off("fluidnc:status", listener);
  },

  onConsoleMessage: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, message: string) =>
      cb(message);
    ipcRenderer.on("fluidnc:console", listener);
    return () => ipcRenderer.off("fluidnc:console", listener);
  },

  onPing: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("fluidnc:ping", listener);
    return () => ipcRenderer.off("fluidnc:ping", listener);
  },

  onFirmwareInfo: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, info: string | null) =>
      cb(info);
    ipcRenderer.on("fluidnc:firmware", listener);
    return () => ipcRenderer.off("fluidnc:firmware", listener);
  },
};

// ─── Serial API ───────────────────────────────────────────────────────────────

const serial: TerraForgeAPI["serial"] = {
  listPorts: () => invoke<string[]>("serial:listPorts"),
  connect: (path, baudRate) => invoke<void>("serial:connect", path, baudRate),
  disconnect: () => invoke<void>("serial:disconnect"),

  onData: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: string) =>
      cb(data);
    ipcRenderer.on("serial:data", listener);
    return () => ipcRenderer.off("serial:data", listener);
  },

  onDisconnected: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, reason: string) =>
      cb(reason);
    ipcRenderer.on("serial:disconnected", listener);
    return () => ipcRenderer.off("serial:disconnected", listener);
  },
};

// ─── File-System API ─────────────────────────────────────────────────────────

const fs: TerraForgeAPI["fs"] = {
  openFileDialog: () => invoke<string | null>("fs:openFileDialog"),
  openImportDialog: (opts?: { allowBitmap?: boolean }) =>
    invoke<string | null>("fs:openImportDialog", opts),
  readFile: (filePath) => invoke<string>("fs:readFile", filePath),
  readFileBinary: (filePath) =>
    invoke<Uint8Array>("fs:readFileBinary", filePath),
  writeFile: (filePath, content) =>
    invoke<void>("fs:writeFile", filePath, content),
  saveGcodeDialog: (defaultName) =>
    invoke<string | null>("fs:saveGcodeDialog", defaultName),
  saveFileDialog: (defaultName) =>
    invoke<string | null>("fs:saveFileDialog", defaultName),
  saveLayoutDialog: (defaultName) =>
    invoke<string | null>("fs:saveLayoutDialog", defaultName),
  openLayoutDialog: () => invoke<string | null>("fs:openLayoutDialog"),
  chooseDirectory: () => invoke<string | null>("fs:chooseDirectory"),

  onMenuImport: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("menu:import", listener);
    return () => ipcRenderer.off("menu:import", listener);
  },
  onMenuOpenLayout: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("menu:openLayout", listener);
    return () => ipcRenderer.off("menu:openLayout", listener);
  },
  onMenuSaveLayout: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("menu:saveLayout", listener);
    return () => ipcRenderer.off("menu:saveLayout", listener);
  },
  onMenuCloseLayout: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("menu:closeLayout", listener);
    return () => ipcRenderer.off("menu:closeLayout", listener);
  },
  setLayoutMenuState: (hasImports) =>
    ipcRenderer.send("menu:setLayoutMenuState", hasImports),

  saveConfigs: (configs) => invoke<void>("fs:saveConfigs", configs),
};

// ─── Tasks API ───────────────────────────────────────────────────────────────

const tasks: TerraForgeAPI["tasks"] = {
  cancel: (taskId) => invoke<void>("tasks:cancel", taskId),

  onTaskUpdate: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      task: BackgroundTask,
    ) => cb(task);
    ipcRenderer.on("task:update", listener);
    return () => ipcRenderer.off("task:update", listener);
  },
};

// ─── Config API ──────────────────────────────────────────────────────────────

const config: TerraForgeAPI["config"] = {
  getMachineConfigs: () => invoke<MachineConfig[]>("config:getMachineConfigs"),
  saveMachineConfig: (cfg) => invoke<void>("config:saveMachineConfig", cfg),
  deleteMachineConfig: (id) => invoke<void>("config:deleteMachineConfig", id),
  getAppConfig: () => invoke<AppConfig>("config:getAppConfig"),
  saveAppConfig: (cfg) => invoke<void>("config:saveAppConfig", cfg),
  exportConfigs: () => invoke<string | null>("config:exportConfigs"),
  importConfigs: () =>
    invoke<{ added: number; skipped: number }>("config:importConfigs"),
  loadPageSizes: () => invoke("config:loadPageSizes"),
  openPageSizesFile: () => invoke("config:openPageSizesFile"),
};

// ─── App API ─────────────────────────────────────────────────────────────────

const appApi: TerraForgeAPI["app"] = {
  getVersion: () => invoke<string>("app:getVersion"),
  setUnsavedChanges: (unsaved) => ipcRenderer.send("app:setUnsavedChanges", unsaved),
  onMenuAbout: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("menu:about", listener);
    return () => ipcRenderer.off("menu:about", listener);
  },
};

// ─── Edit API ─────────────────────────────────────────────────────────────────

const editApi: TerraForgeAPI["edit"] = {
  onMenuCopy: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("menu:editCopy", listener);
    return () => ipcRenderer.off("menu:editCopy", listener);
  },
  onMenuCut: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("menu:editCut", listener);
    return () => ipcRenderer.off("menu:editCut", listener);
  },
  onMenuPaste: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("menu:editPaste", listener);
    return () => ipcRenderer.off("menu:editPaste", listener);
  },
  onMenuSelectAll: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("menu:editSelectAll", listener);
    return () => ipcRenderer.off("menu:editSelectAll", listener);
  },
  setHasSelection: (hasSelection) =>
    ipcRenderer.send("menu:setEditMenuState", hasSelection),
};

// ─── Renderer plugins API ──────────────────────────────────────────────

const rendererPlugins: TerraForgeAPI["rendererPlugins"] = {
  list: () => invoke<RendererPluginScan>("rendererPlugins:list"),
  rescan: () => invoke<RendererPluginScan>("rendererPlugins:rescan"),
  render: (pluginId, context) =>
    invoke<PluginRenderResult>("rendererPlugins:render", pluginId, context),
  installExamples: () => invoke<RendererPluginExampleInstall>("rendererPlugins:installExamples"),
  openFolder: () => invoke<void>("rendererPlugins:openFolder"),
};

// ─── Camera API ───────────────────────────────────────────────────────────────

const camera: TerraForgeAPI["camera"] = {
  start: (feedId, url) => invoke<void>("camera:start", feedId, url),
  stop: (feedId) => invoke<void>("camera:stop", feedId),
  onFrame: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, feedId: string, jpeg: Uint8Array) =>
      cb(feedId, jpeg);
    ipcRenderer.on("camera:frame", listener);
    return () => ipcRenderer.off("camera:frame", listener);
  },
  onStatus: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, feedId: string, status: CameraFeedStatus) =>
      cb(feedId, status);
    ipcRenderer.on("camera:status", listener);
    return () => ipcRenderer.off("camera:status", listener);
  },
};

// ─── Timelapse API ────────────────────────────────────────────────────────────

const timelapse: TerraForgeAPI["timelapse"] = {
  list: (cameraUrl) => invoke<TimelapseList>("timelapse:list", cameraUrl),
  download: (taskId, cameraUrl, id) => invoke<number>("timelapse:download", taskId, cameraUrl, id),
  frame: (cameraUrl, id, n) => invoke<Uint8Array>("timelapse:frame", cameraUrl, id, n),
  thumbnail: (cameraUrl, id) => invoke<Uint8Array | null>("timelapse:thumbnail", cameraUrl, id),
  remove: (cameraUrl, id, where) => invoke<void>("timelapse:remove", cameraUrl, id, where),
  start: (cameraUrl, job) => invoke<void>("timelapse:start", cameraUrl, job),
  stop: (cameraUrl) => invoke<void>("timelapse:stop", cameraUrl),
  openFolder: (cameraUrl, id) => invoke<void>("timelapse:openFolder", cameraUrl, id),
};

// ─── Expose to renderer ───────────────────────────────────────────────────────

const api: TerraForgeAPI = {
  fluidnc,
  serial,
  fs,
  tasks,
  config,
  app: appApi,
  edit: editApi,
  rendererPlugins,
  camera,
  timelapse,
};
contextBridge.exposeInMainWorld("terraForge", api);
