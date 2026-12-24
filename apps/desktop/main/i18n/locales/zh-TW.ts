/**
 * 主程序繁體中文翻譯
 *
 * AI 共享翻譯自 @openchatlab/node-runtime 匯入，
 * Electron 專有翻譯在本檔案定義。
 */
import aiLocale from '@openchatlab/node-runtime/src/ai/i18n/locales/zh-TW'

export default {
  // ===== 通用 =====
  common: {
    error: '錯誤',
  },

  exit: {
    waitMessage: '正在寫入資料，是否等寫入完成後繼續？',
    wait: '等待完成',
    failed: '無法確認所有資源都已安全關閉，請重新開啟 ChatLab 後檢查資料。',
  },
  windowsTray: {
    quitApp: '結束應用程式',
    showApp: '顯示 ChatLab',
  },

  // ===== P0: 更新彈窗 =====
  update: {
    installFailed: '更新安裝失敗。你可以重新啟動 ChatLab 或結束應用程式。',
    restart: '重新啟動',
    newVersionTitle: '發現新版本 v{{version}}',
    newVersionMessage: '發現新版本 v{{version}}',
    newVersionDetail: '是否立即下載並安裝新版本？',
    downloadNow: '立即下載',
    cancel: '取消',
    downloadComplete: '下載完成',
    readyToInstall: '新版本已準備就緒，是否現在安裝？',
    install: '安裝',
    remindLater: '稍後提醒',
    installOnQuit: '稍後（應用退出後自動安裝）',
    upToDate: '已是最新版本',
    requiredTitle: '需要更新 ChatLab',
    requiredMessage: '目前版本 {{currentVersion}} 無法開啟此資料目錄',
    requiredDetail:
      '此資料目錄需要 ChatLab {{minRuntimeVersion}} 或更新版本。為了保護資料，ChatLab 不會使用目前版本開啟資料庫。\n\n選擇立即更新後，應用程式會在背景下載，完成後自動啟動安裝程式；下載期間不會開啟主畫面。你也可以前往官方下載頁面。\n資料目錄：{{userDataDir}}',
    updateNow: '立即更新',
    openDownloadPage: '開啟下載頁面',
    quit: '結束',
    requiredUpdateFailedTitle: '自動更新失敗',
    requiredUpdateFailedMessage: '無法自動升級到所需版本',
    requiredUpdateFailedDetail: '請從官方下載頁面安裝 ChatLab {{minRuntimeVersion}} 或更新版本，然後重新開啟應用程式。',
    openDownloadFailed: '無法開啟下載頁面，請手動前往：',
  },

  // ===== P0: 檔案/目錄對話框 =====
  dialog: {
    selectChatFile: '選擇聊天紀錄檔案',
    chatRecords: '聊天紀錄',
    allFiles: '所有檔案',
    import: '匯入',
    selectDirectory: '選擇目錄',
    selectFolder: '選擇資料夾',
    selectFolderError: '選擇資料夾時發生錯誤：',
  },

  // ===== P1: 資料庫遷移 =====
  database: {
    migrationV1Desc: '在 meta 資料表新增 owner_id 欄位',
    migrationV1Message: '支援「Owner」功能，可在成員清單中設定自己的身份',
    migrationV2Desc: '新增 roles、reply_to_message_id、platform_message_id 欄位',
    migrationV2Message: '支援成員角色、訊息回覆關係和回覆內容預覽',
    migrationV3Desc: '新增會話索引相關資料表（segment、message_context）及 session_gap_threshold 欄位',
    migrationV3Message: '支援會話時間軸瀏覽與 AI 增強分析功能',
    migrationV4Desc: '保留舊版資料庫遷移順序',
    migrationV4Message: '執行輕量相容步驟，不再重建已停用的搜尋索引',
    migrationV5Desc: '修復舊版成員和訊息欄位',
    migrationV5Message: '更新舊版資料庫欄位以相容目前版本',
    migrationV6Desc: '將會話索引升級為 segment 結構',
    migrationV6Message: '升級會話索引結構，並保留現有索引和摘要',
    migrationV7Desc: '修復缺少的會話訊息關聯',
    migrationV7Message: '修復會話索引中缺少的訊息關聯，並保留現有會話和摘要',
    migrationV8Desc: '新增分析工具效能索引',
    migrationV8Message: '為分析工具新增效能索引，提升查詢速度，不影響現有資料',
    migrationV9Desc: '移除已停用的會話全文搜尋索引',
    migrationV9Message: '清理不再使用的衍生搜尋索引，聊天資料不受影響',
    migrationV10Desc: '記錄片段摘要的原訊息涵蓋量',
    migrationV10Message: '記錄每個片段摘要涵蓋的訊息數量，以便重新產生已經過期的摘要',
    integrityError: '資料庫結構不完整：缺少 meta 資料表。建議刪除此資料庫檔案後重新匯入。',
    checkFailed: '資料庫檢查失敗: {{error}}',
  },

  // ===== 工具系統 =====
  tools: {
    notRegistered: '工具 "{{toolName}}" 未註冊',
  },

  // AI shared translations (from @openchatlab/node-runtime)
  ...aiLocale,
}
