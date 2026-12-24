/**
 * Main process English translations
 *
 * AI shared translations imported from @openchatlab/node-runtime;
 * Electron-specific translations defined here.
 */
import aiLocale from '@openchatlab/node-runtime/src/ai/i18n/locales/en-US'

export default {
  // ===== Common =====
  common: {
    error: 'Error',
  },

  exit: {
    waitMessage: 'Data is being written. Wait for it to finish and continue?',
    wait: 'Wait and continue',
    failed: 'Some resources may still be open. Check your data when you reopen ChatLab.',
  },
  windowsTray: {
    quitApp: 'Quit ChatLab',
    showApp: 'Show ChatLab',
  },

  // ===== P0: Update dialogs =====
  update: {
    installFailed: 'The update could not be installed. Restart ChatLab or quit.',
    restart: 'Restart',
    newVersionTitle: 'New version v{{version}} available',
    newVersionMessage: 'New version v{{version}} available',
    newVersionDetail: 'Would you like to download and install the new version?',
    downloadNow: 'Download Now',
    cancel: 'Cancel',
    downloadComplete: 'Download Complete',
    readyToInstall: 'The new version is ready. Install now?',
    install: 'Install',
    remindLater: 'Remind Later',
    installOnQuit: 'Later (auto-install on quit)',
    upToDate: 'You are up to date',
    requiredTitle: 'ChatLab Update Required',
    requiredMessage: 'Version {{currentVersion}} cannot open this data directory',
    requiredDetail:
      'This data directory requires ChatLab {{minRuntimeVersion}} or newer. To protect your data, ChatLab will not open the database with the current version.\n\nAfter you choose Update Now, ChatLab downloads in the background and starts the installer when ready; the main window stays closed during the download. You can also open the official download page.\nData directory: {{userDataDir}}',
    updateNow: 'Update Now',
    openDownloadPage: 'Open Download Page',
    quit: 'Quit',
    requiredUpdateFailedTitle: 'Automatic Update Failed',
    requiredUpdateFailedMessage: 'ChatLab could not update to the required version',
    requiredUpdateFailedDetail:
      'Install ChatLab {{minRuntimeVersion}} or newer from the official download page, then reopen the app.',
    openDownloadFailed: 'Could not open the download page. Open this address manually:',
  },

  // ===== P0: File/directory dialogs =====
  dialog: {
    selectChatFile: 'Select Chat Record File',
    chatRecords: 'Chat Records',
    allFiles: 'All Files',
    import: 'Import',
    selectDirectory: 'Select Directory',
    selectFolder: 'Select Folder',
    selectFolderError: 'Error selecting folder: ',
  },

  // ===== P1: Database migrations =====
  database: {
    migrationV1Desc: 'Add owner_id field to meta table',
    migrationV1Message: 'Support "Owner" feature to set your identity in the member list',
    migrationV2Desc: 'Add roles, reply_to_message_id, platform_message_id fields',
    migrationV2Message: 'Support member roles, message reply relationships and reply preview',
    migrationV3Desc: 'Add session index tables (segment, message_context) and session_gap_threshold field',
    migrationV3Message: 'Support session timeline browsing and AI-enhanced analysis',
    migrationV4Desc: 'Keep the legacy database migration sequence compatible',
    migrationV4Message: 'Apply a lightweight compatibility step without rebuilding removed search data',
    migrationV5Desc: 'Repair legacy member and message fields',
    migrationV5Message: 'Update legacy database fields for compatibility with the current version',
    migrationV6Desc: 'Upgrade the session index to the segment schema',
    migrationV6Message: 'Upgrade the session index structure while preserving existing indexes and summaries',
    migrationV7Desc: 'Repair missing session message mappings',
    migrationV7Message: 'Repair missing session index mappings while preserving existing sessions and summaries',
    migrationV8Desc: 'Add analysis tool performance indexes',
    migrationV8Message:
      'Add performance indexes for analysis tools to speed up queries without affecting existing data',
    migrationV9Desc: 'Remove the obsolete per-session full-text search index',
    migrationV9Message: 'Remove an unused derived search index while preserving all chat data',
    migrationV10Desc: 'Track source message coverage for segment summaries',
    migrationV10Message:
      'Record how many messages each segment summary covers so outdated summaries can be regenerated',
    integrityError:
      'Database structure is incomplete: missing meta table. Please delete this database file and re-import.',
    checkFailed: 'Database check failed: {{error}}',
  },

  // ===== Tool system =====
  tools: {
    notRegistered: 'Tool "{{toolName}}" is not registered',
  },

  // AI shared translations (from @openchatlab/node-runtime)
  ...aiLocale,
}
