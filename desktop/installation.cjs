function createInstallation({ app, platform = process.platform }) {
  const supported = app.isPackaged && platform === 'darwin';
  let error = null;
  const snapshot = () => ({ required: supported && !app.isInApplicationsFolder(), error });
  function install() {
    if (!snapshot().required) return false;
    error = null;
    try {
      const moved = app.moveToApplicationsFolder({ conflictHandler: conflict => {
        if (conflict === 'existsAndRunning') return true;
        error = 'An installed copy already exists. Open it from Applications to use or update it.';
        return false;
      } });
      if (!moved && !error) error = 'Installation was not completed. Choose Install in Applications to try again.';
      return moved;
    } catch (cause) {
      error = 'Could not install in Applications. ' + (cause?.message || 'Check that you have permission to install apps on this Mac.');
      return false;
    }
  }
  return { snapshot, install };
}
module.exports = { createInstallation };
