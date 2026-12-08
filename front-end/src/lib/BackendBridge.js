/**
 * BackendBridge - 后端 WebSocket 桥接服务
 * 
 * 连接后端 serialServer 的 WebSocket (端口19999)，
 * 接收实时传感器数据并转换为前端各组件期望的格式。
 * 
 * 后端推送格式：
 *   手套模式: { data: { HL: { status, arr[256], stamp, HZ }, HR: {...} } }
 *   高频模式: { sitData: { foot1: { status, arr[4096], stamp, HZ }, sit: {...}, ... } }
 *   MAC信息: { macInfo: { ... } }
 * 
 * 前端期望格式：
 *   手套: 256个值的数组 (16x16矩阵)
 *   脚垫: 4096个值的数组 (64x64矩阵)
 *   坐垫: 1024个值的数组 (32x32矩阵)
 */

class BackendBridge {
  constructor() {
    this.ws = null;
    this.isConnected = false;
    this.reconnectTimer = null;
    // 动态确定后端地址
    // 在沙盒测试环境中，通过暴露的公网端口直接连接后端
    // 在本地开发中，直接使用 localhost
    const hostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      // 后端只监听 127.0.0.1，这里直接用 IP，避免 Windows 上 localhost 解析到 ::1 连不上
      this.backendUrl = 'ws://127.0.0.1:19999';
      this.httpUrl = 'http://127.0.0.1:19245';
    } else {
      // 沙盒环境：使用暴露的端口域名
      // 从当前hostname推导后端地址（替换端口前缀）
      const baseHost = hostname.replace(/^\d+-/, '');
      this.backendUrl = `wss://19999-${baseHost}`;
      this.httpUrl = `https://19245-${baseHost}`;
    }

    // 本地 API 令牌：后端只接受携带 X-App-Token 的请求（WS 走查询参数）。
    // 启动时向 /auth/token 领取（仅本机可读）；后端重启后令牌会变，收到 401 时自动重取。
    this._token = '';
    this._tokenPromise = null;
    
    // 事件监听器
    this._listeners = {
      connect: [],
      disconnect: [],
      error: [],
      // 手套数据
      leftHandData: [],   // (arr256) => void
      rightHandData: [],  // (arr256) => void
      // 脚垫数据
      foot1Data: [],      // (arr4096) => void
      foot2Data: [],      // (arr4096) => void
      foot3Data: [],      // (arr4096) => void
      foot4Data: [],      // (arr4096) => void
      // 坐垫数据
      sitData: [],        // (arr1024) => void
      // 设备状态
      deviceStatus: [],   // ({ type, status }) => void
      // MAC信息
      macInfo: [],        // (macInfo) => void
      // 原始数据（用于调试）
      rawData: [],        // (data) => void
    };

    // 设备在线状态
    this.deviceOnline = {};
    
    // FPS统计
    this.frameCount = {};
    this.lastFpsTime = Date.now();
    this.fps = {};
  }

  /* ─── 事件系统 ─── */
  on(event, callback) {
    if (this._listeners[event]) {
      this._listeners[event].push(callback);
    }
    return () => this.off(event, callback);
  }

  off(event, callback) {
    if (this._listeners[event]) {
      this._listeners[event] = this._listeners[event].filter(cb => cb !== callback);
    }
  }

  _emit(event, ...args) {
    if (this._listeners[event]) {
      this._listeners[event].forEach(cb => {
        try { cb(...args); } catch (e) { console.error(`[BackendBridge] listener error:`, e); }
      });
    }
  }

  /* ─── 本地 API 令牌 ─── */
  /**
   * 领取令牌；后端重启后令牌会重新生成，force=true 时强制重取。
   */
  _loadToken(force = false) {
    if (!force && this._token) return Promise.resolve(this._token);
    if (!force && this._tokenPromise) return this._tokenPromise;
    this._tokenPromise = fetch(`${this.httpUrl}/auth/token`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        this._token = (j && j.data && j.data.token) || '';
        return this._token;
      })
      .catch(() => {
        this._token = '';
        this._tokenPromise = null; // 允许下次重试
        return '';
      });
    return this._tokenPromise;
  }

  /**
   * 带令牌的请求封装：自动附加 X-App-Token；遇到 401（后端重启令牌变化）自动重取后重试一次。
   */
  async _fetch(path, options = {}) {
    const token = await this._loadToken();
    const withToken = (tk) => ({
      ...options,
      headers: { ...(options.headers || {}), ...(tk ? { 'X-App-Token': tk } : {}) },
    });
    let res = await fetch(`${this.httpUrl}${path}`, withToken(token));
    if (res.status === 401) {
      const fresh = await this._loadToken(true);
      if (fresh) res = await fetch(`${this.httpUrl}${path}`, withToken(fresh));
    }
    return res;
  }

  /* ─── 连接管理 ─── */
  connect(url) {
    if (url) this.backendUrl = url;
    
    if (this.ws) {
      this.disconnect();
    }

    // 先取令牌再连接：后端只接受带令牌的 WS 连接
    this._loadToken()
      .then((token) => this._openSocket(token))
      .catch(() => this._openSocket(''));
  }

  _openSocket(token) {
    try {
      const sep = this.backendUrl.includes('?') ? '&' : '?';
      const wsUrl = token ? `${this.backendUrl}${sep}token=${encodeURIComponent(token)}` : this.backendUrl;
      console.log(`[BackendBridge] Connecting to ${this.backendUrl}...`);
      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.isConnected = true;
        console.log('[BackendBridge] Connected');
        this._emit('connect');
      };

      this.ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          this._handleMessage(msg);
        } catch (e) {
          // 可能是非JSON数据
          console.warn('[BackendBridge] Non-JSON message:', event.data?.substring(0, 100));
        }
      };

      this.ws.onclose = () => {
        this.isConnected = false;
        console.log('[BackendBridge] Disconnected');
        this._emit('disconnect');
        // 自动重连
        this.reconnectTimer = setTimeout(() => this.connect(), 3000);
      };

      this.ws.onerror = (error) => {
        console.error('[BackendBridge] Error:', error);
        this._emit('error', error);
      };
    } catch (e) {
      console.error('[BackendBridge] Connection failed:', e);
      this.reconnectTimer = setTimeout(() => this.connect(), 3000);
    }
  }

  disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null; // 防止触发重连
      this.ws.close();
      this.ws = null;
    }
    this.isConnected = false;
    this._emit('disconnect');
  }

  /* ─── HTTP API 调用 ─── */
  async getPort() {
    const res = await this._fetch(`/getPort`);
    return res.json();
  }

  async connPort() {
    const res = await this._fetch(`/connPort`);
    return res.json();
  }

  async rescanPort() {
    const res = await this._fetch(`/rescanPort`);
    return res.json();
  }

  async setActiveMode(mode) {
    const res = await this._fetch(`/setActiveMode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
    return res.json();
  }

  /**
   * 设置当前地区（广州/北京）：决定后端垫子线序(foot1/foot4)与数据翻转
   * @param {string} region - 'guangzhou' | 'beijing'
   */
  async setRegion(region) {
    const res = await this._fetch(`/setRegion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ region }),
    });
    return res.json();
  }

  /**
   * 设置脚垫滤波/优化参数
   * @param {string} mode - 'standing' 或 'gait'
   * @param {object} config - { filterEnabled, filterThreshold, filterMinArea, optimizeEnabled, optimizeBad, optimizeGood }
   */
  async setFootFilter(mode, config) {
    const res = await this._fetch(`/setFootFilter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, config }),
    });
    return res.json();
  }

  async getFootFilter() {
    const res = await this._fetch(`/getFootFilter`);
    return res.json();
  }

  async tareGrip() {
    const res = await this._fetch(`/tareGrip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    return res.json();
  }

  async clearGripBaseline() {
    const res = await this._fetch(`/clearGripBaseline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    return res.json();
  }

  async startCol({ name, assessmentId, sampleType, date, colName }) {
    const res = await this._fetch(`/startCol`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, assessmentId, sample_type: sampleType, date, colName }),
    });
    return res.json();
  }

  async endCol() {
    const res = await this._fetch(`/endCol`);
    return res.json();
  }

  async getColHistory() {
    const res = await this._fetch(`/getColHistory`);
    return res.json();
  }

  /* ─── 报告生成 API ─── */

  /**
   * 获取握力报告数据
   * @param {object} params - { timestamp, collectName, leftAssessmentId, rightAssessmentId }
   * @returns {Promise<object>} { code, data: { render_data: { left, right, activeHand } }, msg }
   */
  async getGripReport(params = {}) {
    const res = await this._fetch(`/getHandPdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.json();
  }

  /**
   * 获取站立评估报告数据
   * @param {object} params - { timestamp, assessmentId, fps, threshold_ratio }
   * @returns {Promise<object>} { code, data: { render_data }, msg }
   */
  async getStandingReport(params = {}) {
    const res = await this._fetch(`/getDbHeatmap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.json();
  }

  /**
   * 获取步态评估报告数据
   * @param {object} params - { timestamp, assessmentId, collectName, body_weight_kg }
   * @returns {Promise<object>} { code, data: { render_data }, msg }
   */
  async getGaitReport(params = {}) {
    const res = await this._fetch(`/getFootPdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.json();
  }

  /**
   * 获取起坐评估报告数据
   * @param {object} params - { timestamp, assessmentId, collectName }
   * @returns {Promise<object>} { code, data: { render_data }, msg }
   */
  async getSitStandReport(params = {}) {
    const res = await this._fetch(`/getSitAndFootPdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.json();
  }

  /**
   * 导入分析：把从导出 xlsx 重建好的某项原始帧数据发给后端，跑同一套算法生成 render_data。
   * @param {object} params - { type, board_data/board_times | data_array/fps | stand_data/sit_data/... | leftArr/rightArr/... }
   * @returns {Promise<object>} { code, data: { render_data }, msg }
   */
  async generateReportFromRaw(params = {}) {
    const res = await this._fetch(`/generateReportFromRaw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.json();
  }

  /**
   * 导出采集数据为CSV文件
   * @param {object} params - { assessmentId, assessmentIds, sampleType }
   * @returns {Promise<object>} { code, data: { fileName, filePath, rowCount, dataKeys }, msg }
   */
  async exportCsv(params = {}) {
    const res = await this._fetch(`/exportCsv`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.json();
  }

  /**
   * 获取CSV文件下载URL
   * @param {string} fileName - CSV文件名
   * @returns {string} 下载URL
   */
  // 下载 CSV 通过浏览器 <a> 直接访问，无法加请求头，令牌只能带在查询参数里
  async getCsvDownloadUrl(fileName) {
    const token = await this._loadToken();
    const suffix = token ? `?token=${encodeURIComponent(token)}` : '';
    return `${this.httpUrl}/downloadCsvFile/${encodeURIComponent(fileName)}${suffix}`;
  }

  /* ─── 登录密钥缓存（后端 serial.txt）─── */
  async getSerialCache() {
    const res = await this._fetch(`/serialCache`);
    return res.json();
  }

  async saveSerialCache({ key, orgName }) {
    const res = await this._fetch(`/serialCache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, orgName }),
    });
    return res.json();
  }

  /* ─── 历史记录 API ─── */

  /**
   * 保存评估历史记录到后端数据库
   * @param {object} params - { patientInfo, institution, assessments }
   */
  async saveHistory(params = {}) {
    const res = await this._fetch(`/api/history/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.json();
  }

  /**
   * 搜索历史记录（分页）
   * @param {object} params - { keyword, date, page, pageSize }
   */
  async listHistory(params = {}) {
    const res = await this._fetch(`/api/history/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.json();
  }

  /**
   * 获取单条历史记录
   * @param {string} id - 记录ID
   */
  async getHistory(id) {
    const res = await this._fetch(`/api/history/get`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    return res.json();
  }

  /**
   * 删除单条历史记录
   * @param {string} id - 记录ID
   */
  async deleteHistory(id) {
    const res = await this._fetch(`/api/history/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    return res.json();
  }

  /**
   * 清空所有历史记录
   */
  async clearHistory() {
    const res = await this._fetch(`/api/history/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    return res.json();
  }

  async bindKey(key) {
    const res = await this._fetch(`/bindKey`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    return res.json();
  }

  /* ─── 消息处理 ─── */
  _handleMessage(msg) {
    // 触发原始数据事件
    this._emit('rawData', msg);

    // 手套模式数据: { data: { HL: {...}, HR: {...} } }
    if (msg.data && typeof msg.data === 'object') {
      this._processGloveData(msg.data);
    }

    // 高频模式数据: { sitData: { foot1: {...}, sit: {...}, ... } }
    if (msg.sitData && typeof msg.sitData === 'object') {
      this._processHighHZData(msg.sitData);
    }

    // MAC信息: { macInfo: {...} }
    if (msg.macInfo) {
      this._emit('macInfo', msg.macInfo);
    }
  }

  // 将手套数据规范化为 256 字节（HR 的 Packet1 硬件层面系统性丢失，经常只有 128 字节）
  _normalizeGloveArr(arr) {
    if (!Array.isArray(arr) || arr.length < 128) return null;
    if (arr.length === 256) return arr;
    // 128 字节：补零到 256，前端热力图和数据映射期望 256 个值
    // 注意：128字节是 Packet2 数据，放在 [0..127]，后半补零
    // 这样手掌和手指中间连接处的数据能正确映射
    const padded = new Array(256).fill(0);
    for (let i = 0; i < arr.length; i++) padded[i] = arr[i];
    return padded;
  }

  _processGloveData(data) {
    // 处理HL（左手）
    if (data.HL) {
      const status = data.HL.status;
      this._updateDeviceStatus('HL', status);
      if (status === 'online') {
        const arr = this._normalizeGloveArr(data.HL.arr);
        if (arr) {
          this._emit('leftHandData', arr);
          this._countFrame('HL');
        }
      }
    }

    // 处理HR（右手）
    if (data.HR) {
      const status = data.HR.status;
      this._updateDeviceStatus('HR', status);
      if (status === 'online') {
        const arr = this._normalizeGloveArr(data.HR.arr);
        if (arr) {
          this._emit('rightHandData', arr);
          this._countFrame('HR');
        }
      }
    }
  }

  _processHighHZData(data) {
    // 在高频模式下，后端可能也会包含HL/HR手套数据
    // 处理HL（左手）
    if (data.HL) {
      const status = data.HL.status;
      this._updateDeviceStatus('HL', status);
      if (status === 'online') {
        const arr = this._normalizeGloveArr(data.HL.arr);
        if (arr) {
          this._emit('leftHandData', arr);
          this._countFrame('HL');
        }
      }
    }

    // 处理HR（右手）
    if (data.HR) {
      const status = data.HR.status;
      this._updateDeviceStatus('HR', status);
      if (status === 'online') {
        const arr = this._normalizeGloveArr(data.HR.arr);
        if (arr) {
          this._emit('rightHandData', arr);
          this._countFrame('HR');
        }
      }
    }

    // 处理脚垫
    ['foot1', 'foot2', 'foot3', 'foot4'].forEach(type => {
      if (data[type]) {
        const status = data[type].status;
        this._updateDeviceStatus(type, status);
        if (status === 'online' && Array.isArray(data[type].arr)) {
          this._emit(`${type}Data`, data[type].arr);
          this._countFrame(type);
        }
      }
    });

    // 处理坐垫
    if (data.sit) {
      const status = data.sit.status;
      this._updateDeviceStatus('sit', status);
      if (status === 'online' && Array.isArray(data.sit.arr)) {
        this._emit('sitData', data.sit.arr);
        this._countFrame('sit');
      }
    }
  }

  _updateDeviceStatus(type, status) {
    const prev = this.deviceOnline[type];
    this.deviceOnline[type] = status;
    if (prev !== status) {
      this._emit('deviceStatus', { type, status });
    }
  }

  _countFrame(type) {
    if (!this.frameCount[type]) this.frameCount[type] = 0;
    this.frameCount[type]++;
    
    const now = Date.now();
    if (now - this.lastFpsTime >= 1000) {
      this.fps = { ...this.frameCount };
      this.frameCount = {};
      this.lastFpsTime = now;
    }
  }

  getFps() {
    return { ...this.fps };
  }

  getDeviceStatus() {
    return { ...this.deviceOnline };
  }
}

// 导出单例
export const backendBridge = new BackendBridge();
export default BackendBridge;
