import { ReactionMatrixModal } from './components/ReactionMatrixModal';
import { SharedTlcModal } from './components/SharedTlcModal';
import { ProjectOrganizerModal } from './components/ProjectOrganizerModal';
import { ChemicalLibraryModal, ScaleExperimentModal } from './components/ChemicalLibraryModal';
import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ExperimentProvider, useExperiment } from './context/ExperimentContext';
import { DeviceProvider, useDevice } from './context/DeviceContext';
import { Navbar } from './components/Navbar';
import { Dashboard } from './pages/Dashboard';
import { ExperimentDetail } from './pages/ExperimentDetail';
import { AuthModal } from './components/AuthModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DemoControls } from './components/DemoControls';
import { TemplateRunModal } from './components/TemplateRunModal';
import { PlusCircle, X, FlaskConical, Beaker } from 'lucide-react';

function AppContent() {
  const {
    workspace,
    experiments,
    activeExperiment,
    activeExperimentId,
    setActiveExperimentId,
    createNewExperiment,
    openReactionMatrixModal, openTemplateBuilder
  } = useExperiment();

  const { currentUser, loading, isAuthModalOpen, setIsAuthModalOpen } = useAuth();

  const [dashboardLabel, setDashboardLabel] = useState("Trang chủ");
  const [dashboardTarget, setDashboardTarget] = useState(null);
  const openDashboard = tab => {
    setComparison(null);
    setDashboardTarget({tab});
    setCurrentView('dashboard');
    window.scrollTo(0, 0);
  };
  const [comparison, setComparison] = useState(null);
  const showComparison = ids => {
    setComparison({ ids });
    setCurrentView('dashboard');
  };
  const [currentView, setCurrentView] = useState('dashboard'); // 'dashboard' | 'detail'
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [launchIntent, setLaunchIntent] = useState(null);

  useEffect(() => {
    if (!newModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) {
        setNewModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [newModalOpen]);

  // New Experiment Form State
  const [newCode, setNewCode] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newResearcher, setNewResearcher] = useState('Nghiên cứu viên');
  const [newLabRoom, setNewLabRoom] = useState('Phòng Hóa Dược');
  const [newTargetName, setNewTargetName] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [newSeriesName, setNewSeriesName] = useState('');

  // Keep researcher updated if user logs in
  useEffect(() => {
    if (currentUser?.displayName) {
      setNewResearcher(currentUser.displayName);
    }
  }, [currentUser]);

  const handleOpenNewModal = () => {
    setNewCode(`SYN-${Date.now().toString().slice(-3)}`);
    setNewTitle('');
    setNewTargetName('');
    setNewProjectName('');
    setNewSeriesName('');
    if (currentUser?.displayName) {
      setNewResearcher(currentUser.displayName);
    }
    setNewModalOpen(true);
  };

  const handleCreateConfirm = async (e) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      alert('Vui lòng nhập tên phản ứng thí nghiệm!');
      return;
    }

    try {
      const seriesTrim = newSeriesName.trim();
      const matches = experiments.filter(e => e.seriesId && e.seriesName?.trim() === seriesTrim && (e.projectName || '').trim() === newProjectName.trim());
      if (seriesTrim && new Set(matches.map(e => e.seriesId)).size > 1) {
        alert('Có nhiều loạt trùng tên. Hãy để trống và chọn loạt trong Gom dự án.');
        return;
      }
      await createNewExperiment({
        code: newCode.trim() || 'SYN-EXP',
        title: newTitle.trim(),
        researcher: newResearcher.trim() || currentUser?.displayName || 'Nghiên cứu viên',
        labRoom: newLabRoom.trim(),
        targetName: newTargetName.trim() || 'Sản phẩm mục tiêu',
        projectName: newProjectName.trim(),
        ...(seriesTrim
          ? { seriesId: matches[0]?.seriesId || `SER-${crypto.randomUUID().slice(0, 8)}`, seriesName: seriesTrim }
          : {}),
        creatorId: currentUser?.uid || null,
        creatorEmail: currentUser?.email || null,
        creatorName: currentUser?.displayName || currentUser?.email || newResearcher.trim()
      });

      setNewModalOpen(false);
      setLaunchIntent(null);
      setCurrentView('detail');
    } catch (error) {
      alert(error.message);
    }
  };

  const handleSelectExperiment = (id, intent = null) => {
    setComparison(null);
    setActiveExperimentId(id);
    setLaunchIntent(intent);
    setCurrentView('detail');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-white p-4">
        <FlaskConical className="w-12 h-12 text-teal-400 animate-pulse mb-3" />
        <h2 className="text-base font-bold text-slate-100">Đang khởi tạo Sổ Tay Hóa Dược...</h2>
        <p className="text-xs text-slate-400 mt-1">Đồng bộ dữ liệu phòng thí nghiệm</p>
      </div>
    );
  }

  // Mandatory Authentication Gate: Must be logged in to use the app!
  if (!currentUser) {
    return <AuthModal isPage isOpen />;
  }

  return (
    <div className="min-h-screen bg-slate-100/70 text-slate-800 flex flex-col font-sans">
      <DemoControls />
      {/* Navbar with Dual-mode indicator & quick actions */}
      <Navbar
        onOpenNewModal={handleOpenNewModal}
        onSelectExperiment={handleSelectExperiment}
        onGoToDashboard={() => openDashboard('projects')}
        onOpenGroups={() => openDashboard('groups')}
        currentView={activeExperiment ? currentView : 'dashboard'}
        dashboardLabel={dashboardLabel}
      />

      {/* Main Content Area */}
      <main className="flex-1 pb-16">
        {workspace.status && <div className="no-print mx-auto max-w-screen-xl px-4 py-1 text-sm text-slate-700" role="status">
          <span>Thư viện & Hôm nay · {workspace.status}</span>
          {!workspace.conflicts.length && <button className="ml-3 min-h-[44px] font-semibold text-teal-800" onClick={()=>workspace.sync()}>Đồng bộ ngay</button>}
          {workspace.conflicts.length>0 && <div className="bg-white rounded-xl border p-3">
            {workspace.conflicts.map(c=>{
              const [type,id,exp]=JSON.parse(c.key);
              const show=v=>v==null?'Đã xóa':type==='chemical'?JSON.stringify(v):type==='day'?(v==='byDate'?'Có trong kế hoạch':'Đã bỏ'):String(v);
              return <div key={c.key} className="break-words mb-2">
                <strong>{type==='day'?id+' · '+(experiments.find(e=>e.id===exp)?.code || exp):id}</strong>
                <p>Máy này · {show(c.local)}</p><p>Cloud · {show(c.cloud)}</p>
              </div>;
            })}
            <p>Chỉ áp dụng cho các mục xung đột ở trên.</p>
            <button className="min-h-[44px] px-3 text-teal-800 font-bold" onClick={()=>workspace.sync('cloud')}>Lấy bản cloud</button>
            <button className="min-h-[44px] px-3 text-teal-800 font-bold" onClick={()=>workspace.sync('local')}>Dùng bản máy này</button>
          </div>}
        </div>}
        <ErrorBoundary onReset={() => setCurrentView('dashboard')}>
          {currentView === 'dashboard' || !activeExperiment ? (
            <Dashboard key={currentUser?.uid} comparison={comparison} dashboardTarget={dashboardTarget} onLabel={setDashboardLabel}
              onSelectExperiment={handleSelectExperiment}
              onOpenNewModal={handleOpenNewModal}
            />
          ) : (
            <ExperimentDetail key={activeExperiment.id}
              onBackToDashboard={() => {
                setLaunchIntent(null);
                setCurrentView('dashboard');
              }}
              launchIntent={launchIntent}
              onClearLaunchIntent={() => setLaunchIntent(null)}
            />
          )}
        </ErrorBoundary>
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 py-5 text-center text-xs text-slate-500 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium text-slate-700">
            <FlaskConical className="w-4 h-4 text-teal-600" />
            <span>Sổ Tay Nghiên Cứu Tổng Hợp Hóa Dược</span>
          </div>
          <div className="text-slate-500">
            Thiết kế bởi <span className="font-semibold text-slate-800">Harry Nguyen</span>
          </div>
        </div>
      </footer>

      {/* MODAL: CREATE NEW EXPERIMENT */}
      {newModalOpen && (
        <div className="fixed inset-0 z-[100] modal-safe-top pb-safe flex items-center justify-center p-4 overflow-y-auto">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={() => setNewModalOpen(false)}
          />
          <div className="relative z-10 bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 my-8 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-teal-100 text-teal-700 rounded-xl">
                  <Beaker className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-lg text-slate-900">
                    Tạo Thí Nghiệm Mới
                  </h3>
                  <p className="text-xs text-slate-500">
                    Nhập thông tin phản ứng tổng hợp
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateConfirm} className="space-y-4">
              <div className="grid gap-2 text-sm text-teal-800">
                <button type="button" className="border rounded-xl min-h-[44px]" onClick={() => { setNewModalOpen(false); openReactionMatrixModal({mode:'blank'}); }}>Ma trận khảo sát nhiều điều kiện</button>
                <button type="button" className="border rounded-xl min-h-[44px]" onClick={() => { setNewModalOpen(false); openTemplateBuilder(null); }}>Từ mẫu quy trình đã lưu</button>
              </div>
              {experiments.length>0 && <select defaultValue="" aria-label="Tạo từ phản ứng cũ" className="w-full rounded-xl border p-3 text-sm" onChange={e=>{
                if (!e.target.value) return;
                setNewModalOpen(false);
                openTemplateBuilder(e.target.value);
              }}>
                <option value="">Tạo từ phản ứng cũ…</option>
                {experiments.map(e=><option key={e.id} value={e.id}>{e.code} · {e.title}</option>)}
              </select>}
              <h3 className="font-bold text-slate-800">Phản ứng trắng</h3>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-1">
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Mã TN:
                  </label>
                  <input
                    type="text"
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder="SYN-01"
                    required
                    spellCheck={false}
                    autoCorrect="off"
                    className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm font-mono font-bold text-indigo-700 focus:outline-none"
                  />
                </div>

                <div className="col-span-2">
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Sản phẩm mục tiêu dự kiến:
                  </label>
                  <input
                    type="text"
                    value={newTargetName}
                    onChange={(e) => setNewTargetName(e.target.value)}
                    placeholder="VD: Dẫn xuất Coumarin / Chalcone..."
                    spellCheck={false}
                    autoCorrect="off"
                    className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Tên phản ứng / Thí nghiệm (*):
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="VD: Tổng hợp 4-Methylumbelliferone bằng phản ứng Pechmann"
                  required
                  autoFocus
                  spellCheck={false}
                  autoCorrect="off"
                  className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Nghiên cứu viên:
                  </label>
                  <input
                    type="text"
                    value={newResearcher}
                    onChange={(e) => setNewResearcher(e.target.value)}
                    spellCheck={false}
                    autoCorrect="off"
                    className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Phòng thí nghiệm:
                  </label>
                  <input
                    type="text"
                    value={newLabRoom}
                    onChange={(e) => setNewLabRoom(e.target.value)}
                    spellCheck={false}
                    autoCorrect="off"
                    className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Dự án (tùy chọn):
                  </label>
                  <input
                    type="text"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    placeholder="VD: Đề tài Coumarin"
                    className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Loạt phản ứng cùng mục tiêu (tùy chọn):
                  </label>
                  <input
                    type="text"
                    value={newSeriesName}
                    onChange={(e) => setNewSeriesName(e.target.value)}
                    placeholder="VD: Khảo sát bước đóng vòng"
                    className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setNewModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-xs sm:text-sm text-slate-600 hover:bg-slate-100 font-medium min-h-[44px]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl text-xs sm:text-sm bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md min-h-[44px] flex items-center gap-1.5"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Tạo & Mở Nhật Ký</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONTROLLED PROTOCOL TEMPLATE & A/B/C SERIES BUILDER MODAL */}
      <ReactionMatrixModal onRunsCreated={runs => runs?.length && handleSelectExperiment(runs[0].id)} onOpenCompareForIds={showComparison} />
      <ProjectOrganizerModal onGrouped={ids => {
        setComparison(null);
        setDashboardTarget({tab:'groups', ids});
        setCurrentView('dashboard');
      }} onTemporaryCompare={showComparison} />
      <SharedTlcModal />
      <ChemicalLibraryModal key={currentUser?.uid} />
      <ScaleExperimentModal onCreated={run => run && handleSelectExperiment(run.id)} />
      <TemplateRunModal
        onRunsCreated={(runs) => {
          if (runs?.length === 1) {
            setActiveExperimentId(runs[0].id);
            setLaunchIntent(null);
            setCurrentView('detail');
          } else if (runs?.length > 1) {
            setLaunchIntent(null);
            setCurrentView('dashboard');
          }
        }}
      />

      {/* AUTH MODAL FOR STUDENT SIGN-IN & REGISTER */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
      />
    </div>
  );
}

export default function App() {
  return (
    <DeviceProvider>
      <AuthProvider>
        <ExperimentProvider>
          <AppContent />
        </ExperimentProvider>
      </AuthProvider>
    </DeviceProvider>
  );
}
