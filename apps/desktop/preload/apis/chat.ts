import { request, listen } from '../ipc'
export const chatApi = {
  import: request('chat:import'),
  importDirectory: request('chat:importDirectory'),
  importWithOptions: request('chat:importWithOptions'),
  importBatch: request('chat:importBatch'),
  cancelImportBatch: request('chat:cancelImportBatch'),
  detectFormat: request('chat:detectFormat'),
  scanMultiChatFile: request('chat:scanMultiChatFile'),
  getSupportedFormats: request('chat:getSupportedFormats'),
  prepareImportSource: request('chat:prepareImportSource'),
  importPreparedChat: request('chat:importPreparedChat'),
  releaseImportSource: request('chat:releaseImportSource'),
  analyzeIncrementalImport: request('chat:analyzeIncrementalImport'),
  incrementalImport: request('chat:incrementalImport'),

  importDemo: request('demo:downloadAndImport'),
  onImportProgress: listen('chat:importProgress'),
  onImportBatchProgress: listen('chat:importBatchProgress'),
  onDemoProgress: listen('demo:progress'),
}
