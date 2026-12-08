import React, { useMemo, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAssessment } from '../contexts/AssessmentContext';
import ComprehensiveReport from '../components/report/ComprehensiveReport';
import { buildComprehensiveScoreResult } from '../lib/assessmentScoring';
import { getDeviceRegion, setDeviceRegion, REGION_LABEL } from '../lib/deviceRegion';
import { backendBridge } from '../lib/BackendBridge';

/* ─── 评估项目配置 ─── */
const ASSESSMENTS = [
  {
    key: 'gait',
    num: '1',
    title: '行走步态评估',
    subtitle: 'Gait Analysis',
    desc: '分析行走过程中的步态参数，评估步频、步幅和足底压力变化',
    path: '/assessment/gait',
    accent: '#D97706',
    accentBg: '#FFFBEB',
    iconColor: '#D4C4A0',
    icon: '/icons/walking.png',
    iconBg: 'linear-gradient(135deg, #FFFBEB 0%, #FEF3C7 100%)',
    devices: ['foot1', 'foot2', 'foot3', 'foot4'],
  },
  {
    key: 'standing',
    num: '2',
    title: '静态站立评估',
    subtitle: 'Static Standing',
    desc: '通过足底压力传感器分析站立时的重心分布和平衡稳定性',
    path: '/assessment/standing',
    accent: '#7C3AED',
    accentBg: '#F3EEFF',
    iconColor: '#BEB0D8',
    icon: '/icons/footprint.png',
    iconBg: 'linear-gradient(135deg, #F3EEFF 0%, #E8DEFF 100%)',
    devices: ['foot1'],
  },
  {
    key: 'grip',
    num: '3',
    title: '握力评估',
    subtitle: 'Grip Strength',
    desc: '通过传感器采集手部握力数据，分析各手指力量分布和抓握模式',
    path: '/assessment/grip',
    accent: '#0066CC',
    accentBg: '#E8F2FF',
    iconColor: '#B8CBE0',
    icon: '/icons/hand.png',
    iconBg: 'linear-gradient(135deg, #E8F2FF 0%, #D6E8FA 100%)',
    devices: ['HL', 'HR'],
  },
  {
    key: 'sitstand',
    num: '4',
    title: '起坐能力评估',
    subtitle: 'Sit-to-Stand',
    desc: '评估从坐到站的运动能力，分析起坐过程中的力量和平衡',
    path: '/assessment/sitstand',
    accent: '#059669',
    accentBg: '#ECFDF5',
    iconColor: '#A8C8B8',
    icon: '/icons/sit-stand.png',
    iconBg: 'linear-gradient(135deg, #ECFDF5 0%, #D1FAE5 100%)',
    devices: ['sit', 'foot1'],
  }
];

/* ─── 设备名称映射 ─── */
const DEVICE_LABELS = {
  HL: '左手套',
  HR: '右手套',
  sit: '坐垫',
  foot1: '脚垫1',
  foot2: '脚垫2',
  foot3: '脚垫3',
  foot4: '脚垫4',
};

/* ─── 开始评估：填写对象信息（姓名 / 年龄 / 性别）─── */
function StartAssessmentDialog({ open, onClose, onConfirm }) {
  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) { setName(''); setAge(''); setGender(''); setError(''); }
  }, [open]);

  if (!open) return null;

  const submit = () => {
    const n = name.trim();
    if (!n) { setError('请输入姓名'); return; }
    onConfirm({ name: n, age: age === '' ? '' : (Number(age) || ''), gender });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center zeiss-overlay animate-fadeIn">
      <div className="zeiss-dialog p-8 w-[460px] max-w-[90vw] animate-scaleIn">
        <h3 className="text-lg font-bold mb-1" style={{ color: 'var(--text-primary)' }}>填写评估对象</h3>
        <p className="text-sm mb-5" style={{ color: 'var(--text-tertiary)' }}>输入姓名、年龄、性别后开始评估</p>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-tertiary)' }}>姓名</label>
            <input value={name} onChange={e => { setName(e.target.value); setError(''); }} className="zeiss-input" placeholder="请输入姓名" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-tertiary)' }}>年龄</label>
              <input type="number" min="0" max="120" value={age} onChange={e => setAge(e.target.value)} className="zeiss-input" placeholder="请输入年龄" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-tertiary)' }}>性别</label>
              <select value={gender} onChange={e => setGender(e.target.value)} className="zeiss-select">
                <option value="">未填</option>
                <option value="男">男</option>
                <option value="女">女</option>
              </select>
            </div>
          </div>
        </div>
        {error && <p className="text-sm mt-3" style={{ color: '#DC2626' }}>{error}</p>}

        <div className="grid grid-cols-2 gap-3 mt-7">
          <button onClick={onClose} className="zeiss-btn-secondary py-3">取消</button>
          <button onClick={submit} className="py-3 rounded-[10px] font-semibold text-sm text-white border-none cursor-pointer transition-all" style={{ background: 'var(--zeiss-blue)' }}>进入评估</button>
        </div>
      </div>
    </div>
  );
}

/* ─── 一键连接按钮组件 ─── */
function ConnectButton({ status, onConnect, onDisconnect, onRescan, rescanLoading, deviceOnlineMap, macInfo }) {
  const isConnected = status === 'connected';
  const isConnecting = status === 'connecting';
  const isError = status === 'error';

  // 统计在线设备数
  const allDevices = ['HL', 'HR', 'sit', 'foot1', 'foot2', 'foot3', 'foot4'];
  const onlineCount = allDevices.filter(d => deviceOnlineMap[d] === 'online').length;
  const hasOffline = isConnected && onlineCount < allDevices.length && onlineCount > 0;

  // 解析 MAC 信息：将端口路径映射的 macInfo 转为简洁显示
  const macEntries = macInfo ? Object.entries(macInfo) : [];

  const handleClick = () => {
    if (isConnected || isError) {
      onDisconnect();
    } else if (!isConnecting) {
      onConnect();
    }
  };

  return (
    <div className="flex items-center gap-3">
      {/* 设备状态指示器 */}
      {isConnected && (
        <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-lg"
          style={{ background: 'var(--bg-tertiary)', border: '1px solid var(--border-light)' }}>
          <span className="text-[10px] font-medium" style={{ color: 'var(--text-tertiary)' }}>在线设备</span>
          {allDevices.map(d => (
            <div key={d} className="flex items-center gap-0.5" title={`${DEVICE_LABELS[d]}: ${deviceOnlineMap[d] === 'online' ? '在线' : '离线'}`}>
              <div className="w-1.5 h-1.5 rounded-full transition-colors"
                style={{ background: deviceOnlineMap[d] === 'online' ? '#22c55e' : '#d1d5db' }} />
            </div>
          ))}
          <span className="text-[10px] ml-0.5 tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
            {onlineCount}/{allDevices.length}
          </span>
        </div>
      )}



      {/* 连接按钮 */}
      <button
        onClick={handleClick}
        disabled={isConnecting}
        className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all"
        style={{
          background: isConnected ? '#059669' : isConnecting ? '#6B7B8D' : isError ? '#DC2626' : 'var(--zeiss-blue)',
          color: 'white',
          border: 'none',
          cursor: isConnecting ? 'wait' : 'pointer',
          opacity: isConnecting ? 0.8 : 1,
        }}
      >
        {/* 图标 */}
        {isConnecting ? (
          <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
        ) : isConnected ? (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
          </svg>
        ) : (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
          </svg>
        )}
        {isConnecting ? '连接中...' : isConnected ? '已连接' : isError ? '重新连接' : '一键连接'}
      </button>

      {/* 重新扫描按钮（已连接且有设备离线时显示） */}
      {isConnected && (
        <button
          onClick={onRescan}
          disabled={rescanLoading}
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all"
          style={{
            background: hasOffline ? '#FEF3C7' : 'var(--bg-tertiary)',
            color: hasOffline ? '#D97706' : 'var(--text-tertiary)',
            border: hasOffline ? '1px solid #F59E0B40' : '1px solid var(--border-light)',
            cursor: rescanLoading ? 'wait' : 'pointer',
            opacity: rescanLoading ? 0.7 : 1,
          }}
          title="重新扫描串口，连接掉线设备"
        >
          {rescanLoading ? (
            <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
          ) : (
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          )}
          {rescanLoading ? '连接中...' : '重新连接'}
        </button>
      )}
    </div>
  );
}

/* ─── Dashboard 主页 ─── */
export default function Dashboard() {
  const navigate = useNavigate();
  const {
    institution, patientInfo, setPatientInfo, assessments, resetAssessment, startNewSession,
    deviceConnStatus, deviceOnlineMap, macInfo, connectAllDevices, disconnectAllDevices,
    rescanDevices, rescanLoading,
    reportStatuses, runReportQueue, skipReport, retryReport,
  } = useAssessment();
  const [showResetConfirm, setShowResetConfirm] = useState(null);
  const [showGripTip, setShowGripTip] = useState(false);
  const [gripTipPath, setGripTipPath] = useState('');
  const [showSitStandTip, setShowSitStandTip] = useState(false);
  const [sitStandTipPath, setSitStandTipPath] = useState('');
  const [showComprehensiveReport, setShowComprehensiveReport] = useState(false);
  // 开始评估：填写姓名 / 年龄 / 性别
  const [showStartDialog, setShowStartDialog] = useState(false);
  const [startPath, setStartPath] = useState('');
  const [deviceRegion, setDeviceRegionState] = useState(getDeviceRegion());

  const handleStart = (path) => {
    if (!patientInfo) {
      // 未填写评估对象：先填姓名 / 年龄 / 性别，再进入该项评估
      setStartPath(path);
      setShowStartDialog(true);
      return;
    }
    // 握力评估需要先提示用户带好手套
    if (path === '/assessment/grip') {
      setGripTipPath(path);
      setShowGripTip(true);
    } else if (path === '/assessment/sitstand') {
      setSitStandTipPath(path);
      setShowSitStandTip(true);
    } else {
      navigate(path);
    }
  };

  const confirmReset = () => {
    const key = showResetConfirm;
    resetAssessment(key);
    setShowResetConfirm(null);
    const a = ASSESSMENTS.find(x => x.key === key);
    if (a) navigate(a.path);
  };

  const completedCount = Object.values(assessments).filter(a => a.completed).length;
  const comprehensiveReady = completedCount === 4;

  // ─── 报告收尾闸：采集只入队，回首页统一顺序生成；未全部生成完不放行下一位 ───
  const RS_TYPES = ['gait', 'standing', 'grip', 'sitstand'];
  const RS_LABEL = { gait: '行走步态', standing: '静态站立', grip: '握力', sitstand: '起坐能力' };
  const RS_PATH = { gait: '/assessment/gait', standing: '/assessment/standing', grip: '/assessment/grip', sitstand: '/assessment/sitstand' };
  const rs = reportStatuses || {};
  const rsQueued = RS_TYPES.filter(t => rs[t] === 'queued').length;
  const rsGenerating = RS_TYPES.filter(t => rs[t] === 'generating').length;
  const rsFailed = RS_TYPES.filter(t => rs[t] === 'failed');
  const rsDone = RS_TYPES.filter(t => rs[t] === 'done').length;
  const rsAttempted = RS_TYPES.filter(t => rs[t] && rs[t] !== 'idle').length;
  // 生成中或有失败项 → 盖收尾层（显示进度/失败处理）。排队中(待生成)不盖层。
  const reportSettling = rsGenerating > 0 || rsFailed.length > 0;
  // 有已采集待生成的报告 → 首页显示「生成报告」按钮（手动点击才生成，不再自动跑）
  const hasPendingReports = rsQueued > 0;

  // ─── 填写对象信息后开始评估 ───
  const startWithPatient = ({ name, age, gender }) => {
    startNewSession();
    setPatientInfo({
      name,
      id: '',
      region: '',
      gender: gender || '',
      age: age === '' ? '' : age,
      weight: '',
    });
    setShowStartDialog(false);
    const path = startPath;
    setStartPath('');
    if (path === '/assessment/grip') {
      setGripTipPath(path);
      setShowGripTip(true);
    } else if (path === '/assessment/sitstand') {
      setSitStandTipPath(path);
      setShowSitStandTip(true);
    } else if (path) {
      navigate(path);
    }
  };

  const handleChangePatient = () => {
    setStartPath('');
    setShowStartDialog(true);
  };

  // （已按需求移除"做满四项自动提示切换下一位"：不再每次自动弹提示，换人由操作员手动点「下一位」）
  const currentRecord = useMemo(() => {
    if (!patientInfo) return null;
    const now = new Date();
    return {
      id: 'current-session',
      sessionId: 'current-session',
      patientName: patientInfo.name,
      patientGender: patientInfo.gender,
      patientAge: patientInfo.age,
      patientWeight: patientInfo.weight,
      institution: institution || '',
      assessments,
      date: now.toISOString(),
      dateStr: `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}`,
      updatedAt: now.toISOString(),
    };
  }, [patientInfo, institution, assessments]);
  const comprehensiveScore = useMemo(
    () => currentRecord ? buildComprehensiveScoreResult(assessments, patientInfo || {}) : null,
    [currentRecord, assessments, patientInfo],
  );

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden" style={{ background: 'var(--bg-primary)' }}>
      {/* Header */}
      <header className="h-14 md:h-16 flex items-center justify-between px-4 md:px-8 shrink-0 z-20"
        style={{ background: 'var(--bg-secondary)', borderBottom: '1px solid var(--border-light)', boxShadow: 'var(--shadow-xs)' }}>
        <div className="flex items-center gap-2.5 md:gap-3.5 min-w-0">
          <img src="/logo1.png" alt="Logo" className="w-8 h-8 md:w-9 md:h-9 rounded-lg object-contain shrink-0" />
          <div className="min-w-0">
            <h1 className="text-[13px] md:text-[15px] font-bold tracking-tight truncate" style={{ color: 'var(--text-primary)' }}>
              肌少症/老年人评估及监测系统
            </h1>
            <p className="text-[10px] tracking-[0.15em] hidden md:block" style={{ color: 'var(--text-muted)' }}>
              SARCOPENIA ASSESSMENT & MONITORING SYSTEM
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 md:gap-5 shrink-0">
          {/* ─── 一键连接按钮 ─── */}
          <ConnectButton
            status={deviceConnStatus}
            onConnect={connectAllDevices}
            onDisconnect={disconnectAllDevices}
            onRescan={rescanDevices}
            rescanLoading={rescanLoading}
            deviceOnlineMap={deviceOnlineMap}
            macInfo={macInfo}
          />

          {institution && (
            <span className="text-sm font-medium hidden lg:inline" style={{ color: 'var(--text-secondary)' }}>{institution}</span>
          )}
          <button onClick={() => navigate('/history')}
            className="zeiss-btn-ghost flex items-center gap-1.5 md:gap-2 text-xs md:text-sm">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="hidden sm:inline">历史记录</span>
          </button>
          <div className="flex items-center rounded-full p-0.5 shrink-0"
            style={{ background: 'var(--bg-tertiary)', border: '1px solid var(--border-light)' }}
            title="切换设备地区（线序/预处理：广州 / 北京），进入评估时按该地区处理">
            {['guangzhou', 'beijing'].map(r => (
              <button key={r}
                onClick={() => { setDeviceRegion(r); setDeviceRegionState(r); backendBridge.setRegion(r).catch(() => {}); }}
                className="px-3 py-1 rounded-full text-xs font-semibold transition-all"
                style={deviceRegion === r
                  ? { background: '#059669', color: 'white' }
                  : { background: 'transparent', color: 'var(--text-muted)' }}>
                {REGION_LABEL[r]}
              </button>
            ))}
          </div>
          <button onClick={() => navigate('/', { state: { editMode: true } })}
            className="zeiss-btn-ghost flex items-center gap-1.5 md:gap-2 text-xs md:text-sm"
            title="修改登录信息">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            <span className="hidden sm:inline">设置</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 md:px-8 z-10 overflow-y-auto">
        {/* 进度概览 */}
        <div className="mb-6 md:mb-10 text-center animate-slideUp">
          <h2 className="text-responsive-lg font-bold mb-2" style={{ color: 'var(--text-primary)' }}>选择评估项目</h2>
          <p style={{ color: 'var(--text-tertiary)' }}>
            已完成 <span className="font-bold" style={{ color: 'var(--zeiss-blue)' }}>{completedCount}</span> / <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>4</span> 项评估
            {completedCount === 4 && <span style={{ color: 'var(--success)' }} className="ml-2 font-medium">· 全部完成</span>}
          </p>
          {completedCount > 0 && (
            <button
              onClick={() => {
                const completedTypes = Object.entries(assessments).filter(([,v]) => v.completed).map(([k]) => k);
                const first = completedTypes[0];
                if (first) navigate(`/assessment/${first === 'grip' ? 'grip' : first === 'sitstand' ? 'sitstand' : first === 'standing' ? 'standing' : 'gait'}`, { state: { viewReport: true } });
              }}
              className="mt-3 inline-flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-semibold transition-all"
              style={{ color: '#DC2626', background: '#FEF2F2', border: '1px solid #FCA5A530' }}>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              查看已完成报告
            </button>
          )}
        </div>

        {/* 当前评估对象 */}
        <div className="mb-5 w-full max-w-[680px] rounded-2xl px-7 py-5"
          style={{ background: '#EFF6FF', border: '1px solid #0066CC33' }}>
          {patientInfo ? (
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-14 h-14 rounded-full flex items-center justify-center text-white text-xl font-bold shrink-0"
                  style={{ background: 'var(--zeiss-blue)' }}>
                  {(patientInfo.name || '?')[0]}
                </div>
                <div className="min-w-0">
                  <div className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>当前：{patientInfo.name}</div>
                  <div className="text-xs mt-1 truncate" style={{ color: 'var(--text-tertiary)' }}>
                    {[patientInfo.gender, patientInfo.age !== '' && patientInfo.age != null ? `${patientInfo.age} 岁` : ''].filter(Boolean).join(' · ') || '—'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {hasPendingReports && (
                  <button onClick={() => runReportQueue()}
                    className="text-sm px-4 py-2 rounded-lg font-semibold"
                    style={{ color: 'white', background: '#059669', border: 'none', cursor: 'pointer' }}>
                    生成报告 ({rsQueued})
                  </button>
                )}
                <button onClick={handleChangePatient}
                  className="text-sm px-4 py-2 rounded-lg font-semibold"
                  style={{ color: 'white', background: 'var(--zeiss-blue)', border: 'none', cursor: 'pointer' }}>
                  换人
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>尚未填写评估对象，请填写姓名 / 年龄 / 性别后开始</span>
              <button onClick={() => setShowStartDialog(true)}
                className="text-sm px-4 py-2 rounded-lg font-semibold shrink-0"
                style={{ color: 'var(--zeiss-blue)', background: '#DBEAFE', border: '1px solid #0066CC33', cursor: 'pointer' }}>
                填写信息
              </button>
            </div>
          )}
        </div>

        {/* 四个评估卡片 */}
        <div className="dashboard-grid px-2">
          {ASSESSMENTS.map((item, idx) => {
            const completed = assessments[item.key]?.completed;
            // 检查该评估所需设备的在线状态
            const requiredDevices = item.devices || [];
            const onlineDevices = requiredDevices.filter(d => deviceOnlineMap[d] === 'online');
            const allDevicesOnline = requiredDevices.length > 0 && onlineDevices.length === requiredDevices.length;
            const someDevicesOnline = onlineDevices.length > 0;

            return (
              <div key={item.key}
                className="zeiss-card zeiss-card-interactive p-4 md:p-6 flex flex-col items-center text-center cursor-pointer relative animate-slideUp"
                style={{ animationDelay: `${idx * 80}ms` }}
                onClick={() => !completed && handleStart(item.path)}
              >
                {/* 完成标记 */}
                {completed && (
                  <div className="absolute top-4 right-4 w-6 h-6 rounded-full flex items-center justify-center"
                    style={{ background: 'var(--success)' }}>
                    <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                )}

                {/* 设备状态指示（仅在已连接时显示） */}
                {deviceConnStatus === 'connected' && !completed && (
                  <div className="absolute top-4 right-4 flex items-center gap-1 px-2 py-0.5 rounded-full"
                    style={{
                      background: allDevicesOnline ? 'rgba(34,197,94,0.1)' : someDevicesOnline ? 'rgba(217,119,6,0.1)' : 'rgba(107,123,141,0.1)',
                      border: `1px solid ${allDevicesOnline ? 'rgba(34,197,94,0.3)' : someDevicesOnline ? 'rgba(217,119,6,0.3)' : 'rgba(107,123,141,0.2)'}`,
                    }}>
                    <div className="w-1.5 h-1.5 rounded-full"
                      style={{ background: allDevicesOnline ? '#22c55e' : someDevicesOnline ? '#D97706' : '#9ca3af' }} />
                    <span className="text-[9px] font-medium"
                      style={{ color: allDevicesOnline ? '#059669' : someDevicesOnline ? '#D97706' : '#6B7B8D' }}>
                      {onlineDevices.length}/{requiredDevices.length}
                    </span>
                  </div>
                )}

                {/* 序号标题 */}
                <h3 className="text-[14px] md:text-[18px] font-bold mb-2 md:mb-3 self-start" style={{ color: 'var(--text-primary)' }}>
                  {item.num}.{item.title}
                </h3>

                {/* 大尺寸图标区域 */}
                <div className="w-full aspect-square flex items-center justify-center mb-2 md:mb-4 rounded-2xl"
                  style={{ background: item.iconBg }}>
                  <div className="w-[55%] h-[55%]">
                    <img 
                      src={item.icon} 
                      alt={item.title} 
                      className="w-full h-full object-contain"
                      style={{ opacity: 0.18 }} 
                    />
                  </div>
                </div>

                {/* 描述 */}
                <p className="text-xs leading-relaxed mb-4 flex-1" style={{ color: 'var(--text-tertiary)' }}>
                  {item.desc}
                </p>

                {/* 按钮 */}
                {completed ? (
                  <div className="flex gap-2 w-full">
                    <button onClick={(e) => { e.stopPropagation(); navigate(item.path, { state: { viewReport: true } }); }}
                      className="flex-1 py-2.5 rounded-[10px] text-xs font-semibold transition-all"
                      style={{ background: item.accentBg, color: item.accent, border: `1px solid ${item.accent}30` }}>
                      查看报告
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); setShowResetConfirm(item.key); }}
                      className="zeiss-btn-ghost flex-1 py-2.5 text-xs">
                      重新评估
                    </button>
                  </div>
                ) : (
                  <button className="zeiss-btn-primary w-full py-2.5 text-sm">
                    开始评估
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </main>

      {/* Footer */}
      <footer className="h-8 md:h-10 flex items-center justify-between px-4 md:px-8 shrink-0 z-10">
        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>powered by 矩侨工业</span>
        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>v2.0.0</span>
      </footer>

      {/* 开始评估：填写对象信息 */}
      <StartAssessmentDialog
        open={showStartDialog}
        onClose={() => setShowStartDialog(false)}
        onConfirm={startWithPatient}
      />

      {/* 报告收尾闸：采完4项回首页统一生成报告，未生成完/未处理失败项前盖屏，不放行下一位 */}
      {reportSettling && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center zeiss-overlay animate-fadeIn">
          <div className="zeiss-dialog p-8 w-[460px] max-w-[92vw] animate-scaleIn">
            <div className="flex items-center gap-3 mb-5">
              {rsFailed.length === 0 ? (
                <svg className="w-8 h-8 animate-spin" style={{ color: 'var(--zeiss-blue)' }} fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              ) : (
                <div className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: '#FEF2F2' }}>
                  <svg className="w-5 h-5" style={{ color: '#DC2626' }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M4.93 19h14.14a2 2 0 001.74-3l-7.07-12a2 2 0 00-3.48 0l-7.07 12a2 2 0 001.74 3z" /></svg>
                </div>
              )}
              <div>
                <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  {rsFailed.length ? '部分报告生成失败' : '正在生成本次筛查报告'}
                </h3>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {rsFailed.length ? '请对失败项选择「重测」或「跳过」后再进入下一位' : '请稍候，全部生成完成后才能进入下一个用户'}
                </p>
              </div>
            </div>
            <div className="h-2 rounded-full overflow-hidden mb-1" style={{ background: 'var(--border-light)' }}>
              <div className="h-full rounded-full transition-all"
                style={{ width: `${rsAttempted ? Math.round((rsDone / rsAttempted) * 100) : 0}%`, background: 'linear-gradient(135deg, #0891B2, #06B6D4)' }} />
            </div>
            <div className="text-right text-xs mb-3" style={{ color: 'var(--text-muted)' }}>已完成 {rsDone}/{rsAttempted}</div>
            <div className="space-y-2">
              {RS_TYPES.filter(t => rs[t] && rs[t] !== 'idle').map(t => (
                <div key={t} className="flex items-center justify-between px-3 py-2 rounded-lg" style={{ background: 'var(--bg-secondary)' }}>
                  <span className="text-sm" style={{ color: 'var(--text-primary)' }}>{RS_LABEL[t]}</span>
                  {rs[t] === 'done' && <span className="text-xs" style={{ color: '#059669' }}>✓ 已生成</span>}
                  {rs[t] === 'skipped' && <span className="text-xs" style={{ color: 'var(--text-muted)' }}>已跳过（未测）</span>}
                  {rs[t] === 'generating' && <span className="text-xs" style={{ color: 'var(--zeiss-blue)' }}>生成中…</span>}
                  {rs[t] === 'queued' && <span className="text-xs" style={{ color: 'var(--text-muted)' }}>排队中</span>}
                  {rs[t] === 'failed' && (
                    <span className="flex items-center gap-2">
                      <button onClick={() => { retryReport(t); navigate(RS_PATH[t]); }}
                        className="text-xs px-2.5 py-1 rounded-md" style={{ color: '#fff', background: 'var(--zeiss-blue)', border: 'none', cursor: 'pointer' }}>重测</button>
                      <button onClick={() => skipReport(t)}
                        className="text-xs px-2.5 py-1 rounded-md" style={{ color: 'var(--text-tertiary)', background: 'var(--bg-tertiary)', border: '1px solid var(--border-light)', cursor: 'pointer' }}>跳过</button>
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 握力评估手套提示弹窗 */}
      {showGripTip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center zeiss-overlay animate-fadeIn">
          <div className="zeiss-dialog p-8 w-[460px] max-w-[90vw] animate-scaleIn text-center">
            <div className="w-16 h-16 mx-auto mb-5 rounded-full flex items-center justify-center"
              style={{ background: '#E8F2FF' }}>
              <svg className="w-8 h-8" style={{ color: '#0066CC' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <h3 className="text-lg font-bold mb-2" style={{ color: 'var(--text-primary)' }}>握力评估准备</h3>
            <p className="text-sm leading-relaxed mb-6" style={{ color: 'var(--text-tertiary)' }}>
              请确保被评估者已<span className="font-semibold" style={{ color: '#0066CC' }}>戴好手套</span>，并保持<span className="font-semibold" style={{ color: '#0066CC' }}>指尖贴合</span>，<span className="font-semibold" style={{ color: '#0066CC' }}>手掌朝上展开五指</span>，以确保数据采集的准确性。
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button onClick={() => setShowGripTip(false)} className="zeiss-btn-secondary py-3 text-sm">取消</button>
              <button
                onClick={() => { setShowGripTip(false); navigate(gripTipPath); }}
                className="py-3 rounded-[10px] font-semibold text-sm text-white border-none cursor-pointer transition-all"
                style={{ background: 'var(--zeiss-blue)' }}>
                开始评估
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 起坐评估提示弹窗 */}
      {showSitStandTip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center zeiss-overlay animate-fadeIn">
          <div className="zeiss-dialog p-8 w-[460px] max-w-[90vw] animate-scaleIn text-center">
            <div className="w-16 h-16 mx-auto mb-5 rounded-full flex items-center justify-center"
              style={{ background: '#ECFDF5' }}>
              <svg className="w-8 h-8" style={{ color: '#059669' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <h3 className="text-lg font-bold mb-2" style={{ color: 'var(--text-primary)' }}>起坐能力评估准备</h3>
            <p className="text-sm leading-relaxed mb-6" style={{ color: 'var(--text-tertiary)' }}>
              请被评估者坐在椅子上，<span className="font-semibold" style={{ color: '#059669' }}>双手交叉放于胸前</span>。
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button onClick={() => setShowSitStandTip(false)} className="zeiss-btn-secondary py-3 text-sm">取消</button>
              <button
                onClick={() => { setShowSitStandTip(false); navigate(sitStandTipPath); }}
                className="py-3 rounded-[10px] font-semibold text-sm text-white border-none cursor-pointer transition-all"
                style={{ background: '#059669' }}>
                开始评估
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 重新评估确认弹窗 */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center zeiss-overlay animate-fadeIn">
          <div className="zeiss-dialog p-8 w-[420px] animate-scaleIn text-center">
            <div className="w-12 h-12 mx-auto mb-4 rounded-full flex items-center justify-center"
              style={{ background: 'var(--warning-light)' }}>
              <svg className="w-6 h-6" style={{ color: 'var(--warning)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <p className="text-base mb-6" style={{ color: 'var(--text-primary)' }}>重新评估会覆盖现有报告，确认继续？</p>
            <div className="flex gap-3">
              <button onClick={() => setShowResetConfirm(null)} className="zeiss-btn-secondary flex-1 py-3 text-sm">取消</button>
              <button onClick={confirmReset}
                className="flex-1 py-3 rounded-[10px] text-sm font-semibold text-white border-none cursor-pointer"
                style={{ background: 'var(--warning)' }}>
                确认重新评估
              </button>
            </div>
          </div>
        </div>
      )}

      {showComprehensiveReport && currentRecord && (
        <div className="fixed inset-0 z-40" style={{ background: 'var(--bg-primary)' }}>
          <ComprehensiveReport record={currentRecord} onClose={() => setShowComprehensiveReport(false)} />
        </div>
      )}
    </div>
  );
}
