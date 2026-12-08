/**
 * 自动更新模块
 * 使用 electron-updater 实现应用在线更新
 * 更新源: GitHub Releases (PewingXu/laonianren-express)
 */
const { autoUpdater } = require('electron-updater')
const { ipcMain, BrowserWindow } = require('electron')

// 更新源：GitHub Releases（打包时用 electron-builder --publish always 上传安装包与 latest.yml）
const UPDATE_OWNER = 'PewingXu'
const UPDATE_REPO = 'laonianren-express'

// 更新检查间隔（毫秒）- 默认每30分钟检查一次
const CHECK_INTERVAL = 30 * 60 * 1000

let checkTimer = null
let updaterEnabled = false
let updaterIpcRegistered = false

function startAutomaticChecks(mainWindow) {
  // 启动后延迟检查更新（给应用5秒启动时间）
  setTimeout(() => {
    console.log('[updater] first update check after startup')
    autoUpdater.checkForUpdates().catch(err => {
      console.error('[updater] startup update check failed:', err.message)
    })
  }, 5000)

  // scheduled update check
  checkTimer = setInterval(() => {
    console.log('[updater] scheduled update check')
    autoUpdater.checkForUpdates().catch(err => {
      console.error('[updater] scheduled update check failed:', err.message)
    })
  }, CHECK_INTERVAL)
}

function registerUpdaterIpcHandlers() {
  if (updaterIpcRegistered) return
  updaterIpcRegistered = true

  ipcMain.handle('check-for-update', async () => {
    if (!updaterEnabled) {
      return { success: false, error: 'auto updater is disabled in development mode' }
    }
    try {
      const result = await autoUpdater.checkForUpdates()
      return { success: true, data: result }
    } catch (err) {
      console.error('[updater] update check failed:', err.message)
      return { success: false, error: err.message }
    }
  })

  ipcMain.handle('download-update', async () => {
    if (!updaterEnabled) {
      return { success: false, error: 'auto updater is disabled in development mode' }
    }
    try {
      await autoUpdater.downloadUpdate()
      return { success: true }
    } catch (err) {
      console.error('[updater] update download failed:', err.message)
      return { success: false, error: err.message }
    }
  })

  ipcMain.handle('install-update', () => {
    if (!updaterEnabled) {
      return { success: false, error: 'auto updater is disabled in development mode' }
    }
    autoUpdater.quitAndInstall(false, true)
    return { success: true }
  })

  ipcMain.handle('get-app-version', () => {
    const { app } = require('electron')
    return {
      version: app.getVersion(),
      releasePageUrl: `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases`,
      updaterEnabled
    }
  })
}

/**
 * 初始化自动更新
 * @param {BrowserWindow} mainWindow - 主窗口实例
 */
function initAutoUpdater(mainWindow) {
  registerUpdaterIpcHandlers()
  updaterEnabled = true

  // 配置更新源：GitHub Releases（仓库为公开仓库，读取 Releases 不需要令牌）
  autoUpdater.setFeedURL({
    provider: 'github',
    owner: UPDATE_OWNER,
    repo: UPDATE_REPO,
  })

  // 禁用自动下载，让用户确认后再下载
  autoUpdater.autoDownload = false

  // 允许降级（可选）
  autoUpdater.allowDowngrade = false

  // 允许预发布版本（可选）
  autoUpdater.allowPrerelease = false

  // 日志输出
  autoUpdater.logger = {
    info: (...args) => console.log('[updater]', ...args),
    warn: (...args) => console.warn('[updater]', ...args),
    error: (...args) => console.error('[updater]', ...args),
    debug: (...args) => console.log('[updater:debug]', ...args)
  }

  // ====== 事件监听 ======

  // 检查更新时
  autoUpdater.on('checking-for-update', () => {
    console.log('[updater] checking for updates...')
    sendToRenderer(mainWindow, 'update-status', {
      status: 'checking',
      message: 'checking for updates...'
    })
  })

  // 发现新版本
  autoUpdater.on('update-available', (info) => {
    console.log('[updater] new version found:', info.version)
    sendToRenderer(mainWindow, 'update-status', {
      status: 'available',
      message: `发现新版本 v${info.version}`,
      version: info.version,
      releaseNotes: info.releaseNotes || '',
      releaseDate: info.releaseDate || ''
    })
  })

  // 没有新版本
  autoUpdater.on('update-not-available', (info) => {
    console.log('[updater] already up to date:', info.version)
    sendToRenderer(mainWindow, 'update-status', {
      status: 'not-available',
      message: '当前已是最新版本',
      version: info.version
    })
  })

  // 下载进度
  autoUpdater.on('download-progress', (progress) => {
    const percent = Math.round(progress.percent)
    console.log(`[updater] download progress: ${percent}%`)
    sendToRenderer(mainWindow, 'update-status', {
      status: 'downloading',
      message: `正在下载更新: ${percent}%`,
      percent: percent,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total
    })
  })

  // 下载完成
  autoUpdater.on('update-downloaded', (info) => {
    console.log('[updater] update downloaded:', info.version)
    sendToRenderer(mainWindow, 'update-status', {
      status: 'downloaded',
      message: `v${info.version} 已下载完成，重启即可安装`,
      version: info.version
    })
  })

  // 更新错误
  autoUpdater.on('error', (err) => {
    console.error('[updater] update error:', err.message)
    sendToRenderer(mainWindow, 'update-status', {
      status: 'error',
      message: `更新检查失败: ${err.message}`
    })
  })

  // 直接开始自动检查。离线时 checkForUpdates 会抛错，交给上面的 error 事件记录，不影响应用使用。
  startAutomaticChecks(mainWindow)
}

/**
 * 向渲染进程发送消息
 */
function sendToRenderer(win, channel, data) {
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, data)
  }
}

/**
 * 清理更新定时器
 */
function cleanupUpdater() {
  if (checkTimer) {
    clearInterval(checkTimer)
    checkTimer = null
  }
}

module.exports = {
  initAutoUpdater,
  registerUpdaterIpcHandlers,
  cleanupUpdater
}
