// The only bridge between the retro UI and the app. The renderer never
// touches the file system or network; every call is validated in main.
const {contextBridge, ipcRenderer, webUtils} = require('electron');

const call = async (channel, ...args) => {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result?.ok) throw new Error(result?.error || 'Something went wrong.');
  return result.value;
};

contextBridge.exposeInMainWorld('gob', {
  info: () => call('app:info'),
  settings: () => call('settings:get'),
  setSettings: patch => call('settings:set', patch),
  jobs: () => call('jobs:list'),
  start: input => call('jobs:start', input),
  pause: id => call('jobs:pause', id),
  resume: id => call('jobs:resume', id),
  retry: id => call('jobs:retry', id),
  pauseAll: () => call('jobs:pauseAll'),
  resumeAll: () => call('jobs:resumeAll'),
  details: id => call('jobs:details', id),
  remove: (id, deleteFiles) => call('jobs:remove', id, deleteFiles === true),
  again: id => call('jobs:again', id),
  openFile: id => call('files:open', id),
  reveal: id => call('files:reveal', id),
  openLog: id => call('files:log', id),
  chooseFolder: current => call('dialog:folder', current),
  detect: text => call('link:detect', text),
  clipboardLink: () => call('clipboard:link'),
  urlFromShortcut: file => call('drop:urlfile', webUtils.getPathForFile(file)),
  checkUpdate: () => call('update:check'),
  installUpdate: () => call('update:install'),
  updateState: () => call('update:state'),
  openData: () => call('data:open'),
  openOldData: () => call('data:openOld'),
  countPartials: () => call('partials:list'),
  clearPartials: () => call('partials:clear'),
  googleStatus: () => call('google:status'),
  googleSignIn: () => call('google:signIn'),
  googleSignOut: () => call('google:signOut'),
  googleImport: () => call('google:importCookies'),
  minimize: () => call('window:minimize'),
  maximize: () => call('window:maximize'),
  close: () => call('window:close'),
  on: callback => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('gob:event', listener);
    return () => ipcRenderer.removeListener('gob:event', listener);
  }
});
