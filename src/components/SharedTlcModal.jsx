import React, { useState, useEffect, useMemo } from 'react';
import {
  Layers,
  X,
  Plus,
  Trash2,
  Camera,
  Sun,
  Moon,
  Droplet,
  AlertTriangle,
  CheckCircle2,
  Unlink
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { DecimalInput } from './DecimalInput.jsx';
import { formatDecimal } from '../domain/display.js';
import {
  SHARED_TLC_LANE_TYPES,
  SHARED_TLC_SPOT_ROLES,
  computeValidatedLaneSpotRf,
  describeSharedTlcImpact
} from '../domain/sharedTlc.js';

const toLocalDatetimeInput = (isoStr) => {
  const d = isoStr ? new Date(isoStr) : new Date();
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n) => String(n).padStart(2, '0');
  return `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}T${pad(valid.getHours())}:${pad(valid.getMinutes())}`;
};

export function SharedTlcModal() {
  const {
    experiments,
    allExperiments,
    sharedTlcModalConfig,
    closeSharedTlcModal,
    saveSharedTlcPlate,
    unlinkExperimentFromSharedTlc,
    uploadImage
  } = useExperiment();

  const isOpen = Boolean(sharedTlcModalConfig);
  const existingPlate = sharedTlcModalConfig?.existingPlate || null;

  const [eluent, setEluent] = useState('');
  const [stainName, setStainName] = useState('');
  const [solventFrontMm, setSolventFrontMm] = useState('');
  const [captureDatetime, setCaptureDatetime] = useState('');
  const [timestampModified, setTimestampModified] = useState(false);
  const [generalNotes, setGeneralNotes] = useState('');
  const [images, setImages] = useState({ uv254: null, uv365: null, reagent: null });
  const [lanes, setLanes] = useState([]);
  const [uploadingSlot, setUploadingSlot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [plateId,setPlateId] = useState('');
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (!sharedTlcModalConfig) return;
    setFeedback(null);
    setPlateId(existingPlate?.sharedTlcId || existingPlate?.id || 'stlc-'+crypto.randomUUID());
    setTimestampModified(false);

    if (existingPlate) {
      setEluent(existingPlate.eluent || '');
      setStainName(existingPlate.stainName || '');
      setSolventFrontMm(String(existingPlate.solventFrontMm || ''));
      setCaptureDatetime(toLocalDatetimeInput(existingPlate.timestamp));
      setGeneralNotes(existingPlate.generalNotes || '');
      setImages({
        uv254: existingPlate.images?.uv254 || null,
        uv365: existingPlate.images?.uv365 || null,
        reagent: existingPlate.images?.reagent || null
      });
      setLanes(structuredClone(existingPlate.lanes || []));
      return;
    }

    const selectedIds = Array.isArray(sharedTlcModalConfig.selectedIds)
      ? sharedTlcModalConfig.selectedIds
      : [];
    const targetExps = selectedIds
      .map((id) => experiments.find((e) => e.id === id))
      .filter(Boolean);

    setEluent('');
    setStainName('');
    setSolventFrontMm('');
    setCaptureDatetime(toLocalDatetimeInput(new Date().toISOString()));
    setGeneralNotes('');
    setImages({ uv254: null, uv365: null, reagent: null });

    const initialLanes = [
      {
        id: `lane-${crypto.randomUUID()}`,
        laneType: 'sm',
        label: 'Chất đầu (SM)',
        experimentId: null,
        experimentCode: '',
        spots: [{ id: `spot-${crypto.randomUUID()}`, label: 'SM', role: 'sm', isSelectedForComparison: false, distance: '', rf: '' }],
        notes: ''
      },
      ...targetExps.map((exp) => ({
        id: `lane-${crypto.randomUUID()}`,
        laneType: 'reaction',
        label: exp.code || 'Mẻ',
        experimentId: exp.id,
        experimentCode: exp.code || '',
        spots: [
          {
            id: `spot-${crypto.randomUUID()}`,
            label: 'Vết 1',
            role: 'unspecified',
            isSelectedForComparison: false,
            distance: '',
            rf: ''
          }
        ],
        notes: ''
      }))
    ];
    setLanes(initialLanes);
  }, [sharedTlcModalConfig]);

  useDialogKeys({
    active: isOpen,
    onClose: closeSharedTlcModal,
    busy: busy || Boolean(uploadingSlot)
  });

  const impactInfo = useMemo(() => {
    if (!existingPlate?.sharedTlcId) return null;
    return describeSharedTlcImpact(allExperiments, existingPlate.sharedTlcId);
  }, [allExperiments, existingPlate?.sharedTlcId]);

  if (!isOpen) return null;

  // Upload each image ONCE; if an upload fails, preserve already-uploaded slots & form state!
  const handlePhotoUpload = async (slot, e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (existingPlate && images[slot] && impactInfo?.totalAffected > 1) {
      const ok = window.confirm(
        `Thay ảnh ${slot.toUpperCase()} sẽ cập nhật bản TLC chung đang được dùng bởi ${impactInfo.totalAffected} phản ứng (${impactInfo.codes.join(', ')}).\nTiếp tục thay ảnh?`
      );
      if (!ok) return;
    }
    setUploadingSlot(slot);
    setFeedback(null);
    try {
      const uploadedUrl = await uploadImage(file, 'shared_tlc');
      setImages((prev) => ({ ...prev, [slot]: uploadedUrl }));
    } catch (err) {
      setFeedback({
        error: true,
        message: `Tải ảnh ${slot.toUpperCase()} chưa thành công (${err?.message || 'Lỗi mạng'}). Các ảnh và dữ liệu lane đã nhập vẫn được giữ nguyên để bạn thử lại.`
      });
    } finally {
      setUploadingSlot(null);
    }
  };

  const addLane = (laneType = 'reaction', expId = '') => {
    const matchedExp = expId ? experiments.find((e) => e.id === expId) : null;
    const defaultLabel =
      laneType === 'sm'
        ? 'Chất đầu (SM)'
        : laneType === 'reference'
        ? 'Chất đối chiếu'
        : laneType === 'cospot'
        ? 'Co-spot'
        : matchedExp?.code || `Lane ${lanes.length + 1}`;

    setLanes((prev) => [
      ...prev,
      {
        id: `lane-${crypto.randomUUID()}`,
        laneType,
        label: defaultLabel,
        experimentId: matchedExp?.id || null,
        experimentCode: matchedExp?.code || '',
        spots: [{ id: `spot-${crypto.randomUUID()}`, label: 'Vết 1', role: 'unspecified', isSelectedForComparison: false, distance: '', rf: '' }],
        notes: ''
      }
    ]);
  };

  const updateLane = (laneId, patch) => {
    setLanes((prev) =>
      prev.map((l) => {
        if (l.id !== laneId) return l;
        const next = { ...l, ...patch };
        if (patch.experimentId !== undefined) {
          const matched = experiments.find((e) => e.id === patch.experimentId);
          next.experimentCode = matched?.code || '';
          if (matched && (!l.label || l.label.startsWith('Lane '))) {
            next.label = matched.code;
          }
        }
        return next;
      })
    );
  };

  const updateSpot = (laneId, spotId, patch) => {
    setLanes((prev) =>
      prev.map((l) => {
        if (l.id !== laneId) return l;
        return {
          ...l,
          spots: l.spots.map((sp) => (sp.id === spotId ? { ...sp, ...patch } : sp))
        };
      })
    );
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const parsedTime = captureDatetime ? new Date(captureDatetime) : null;
      const explicitIso =
        parsedTime && !Number.isNaN(parsedTime.getTime())
          ? parsedTime.toISOString()
          : new Date().toISOString();

      const report = await saveSharedTlcPlate({
        sharedTlcId:plateId, existingPlate,
        timestamp: explicitIso,
        overrideTimestamp: timestampModified,
        eluent,
        stainName,
        solventFrontMm,
        images,
        generalNotes,
        lanes
      });

      if (report.failed.length > 0) {
        setFeedback({
          error: true,
          message: `Đã lưu cho ${report.saved.length + report.pending.length} mẻ, lỗi ${report.failed.length} mẻ (${report.failed.map((f) => f.code || f.id).join(', ')}).`
        });
        return;
      }
      closeSharedTlcModal();
    } catch (err) {
      setFeedback({ error: true, message: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[125] modal-safe-top pb-safe flex items-center justify-center p-2 sm:p-4">
      <div className="fixed inset-0 bg-slate-900/75 backdrop-blur-xs" onClick={closeSharedTlcModal} />
      <form
        onSubmit={handleSave}
        role="dialog"
        aria-modal="true"
        aria-label="Bản sắc ký mỏng TLC chung cho nhiều phản ứng"
        className="relative z-10 bg-white rounded-3xl max-w-5xl w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
      >
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-sky-600 rounded-xl">
              <Layers className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold">
                {existingPlate ? 'Chỉnh sửa Bản TLC Chung Nhiều Phản Ứng' : 'Tạo Bản TLC Chung Nhiều Phản Ứng'}
              </h2>
              <p className="text-xs text-slate-300">
                Lưu mỗi ảnh 1 lần duy nhất · Mỗi lane ghi nhận nhiều vết, Rf từ chung đường gốc & nhận xét độc lập cho từng mẻ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeSharedTlcModal}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {impactInfo && impactInfo.totalAffected > 1 && (
            <div className="bg-indigo-50 border border-indigo-200 text-indigo-950 rounded-2xl p-3.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
              <span>
                Phạm vi bản TLC chung này: đang gắn với <strong>{impactInfo.totalAffected} phản ứng</strong> ({impactInfo.codes.join(', ')}). Thay đổi hệ dung môi/tuyến/ảnh sẽ áp dụng chung; nhận xét từng lane giữ riêng cho từng mẻ.
              </span>
              {sharedTlcModalConfig?.focusExperimentId && (
                <button
                  type="button"
                  onClick={async () => {
                    const focusExp = experiments.find((ex) => ex.id === sharedTlcModalConfig.focusExperimentId);
                    if (
                      window.confirm(
                        `Gỡ phản ứng ${focusExp?.code || ''} khỏi bản TLC chung này?\n(Các phản ứng còn lại vẫn giữ đầy đủ 3 hình ảnh và dữ liệu lane của chúng)`
                      )
                    ) {
                      await unlinkExperimentFromSharedTlc(existingPlate.sharedTlcId, sharedTlcModalConfig.focusExperimentId);
                      closeSharedTlcModal();
                    }
                  }}
                  className="bg-white hover:bg-rose-50 text-rose-800 border border-rose-300 font-bold px-3 py-1.5 rounded-xl inline-flex items-center gap-1.5 min-h-[36px] cursor-pointer"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>Gỡ riêng mẻ này khỏi bản chung</span>
                </button>
              )}
            </div>
          )}

          {/* Plate Metadata & Solvent Front */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs">
            <label className="font-bold text-slate-700">
              Hệ dung môi giải ly (*)
              <input
                type="text"
                required
                value={eluent}
                onChange={(e) => setEluent(e.target.value)}
                placeholder="VD: Hexan : EtOAc (3 : 1)"
                className="w-full mt-1 bg-white border border-slate-300 rounded-xl px-3 py-2 font-semibold min-h-[42px]"
              />
            </label>
            <label className="font-bold text-slate-700">
              Tuyến dung môi chung (mm, &gt; 0)
              <DecimalInput
                value={solventFrontMm}
                onChange={(e) => setSolventFrontMm(e.target.value)}
                placeholder="50"
                className="w-full mt-1 bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold text-teal-900 min-h-[42px]"
              />
            </label>
            <label className="font-bold text-slate-700">
              Thuốc thử hiện màu
              <input
                type="text"
                value={stainName}
                onChange={(e) => setStainName(e.target.value)}
                placeholder="Vanillin / H2SO4"
                className="w-full mt-1 bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
              />
            </label>
            <label className="font-bold text-slate-700">
              Giờ chấm bản (giữ mốc gốc khi sửa)
              <input
                type="datetime-local"
                value={captureDatetime}
                onChange={(e) => {
                  setCaptureDatetime(e.target.value);
                  setTimestampModified(true);
                }}
                className="w-full mt-1 bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono min-h-[42px]"
              />
            </label>
          </div>

          {/* 3 Shared Spectral Channels (Uploaded Once!) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {[
              { key: 'uv254', label: 'Kênh 1: UV 254 nm', icon: Sun },
              { key: 'uv365', label: 'Kênh 2: UV 365 nm', icon: Moon },
              { key: 'reagent', label: `Kênh 3: ${stainName || 'Hiện màu'}`, icon: Droplet }
            ].map(({ key, label, icon: Icon }) => (
              <div key={key} className="border border-slate-200 rounded-2xl p-3 bg-slate-50 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Icon className="w-4 h-4 text-teal-700" />
                    <span>{label}</span>
                  </span>
                  <label className="bg-slate-900 hover:bg-slate-800 text-white font-bold px-2.5 py-1.5 rounded-xl inline-flex items-center gap-1 min-h-[36px] cursor-pointer">
                    <Camera className="w-3.5 h-3.5" />
                    <span>{uploadingSlot === key ? 'Đang tải...' : images[key] ? 'Đổi ảnh' : 'Tải ảnh'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={Boolean(uploadingSlot)}
                      onChange={(e) => handlePhotoUpload(key, e)}
                      className="sr-only"
                    />
                  </label>
                </div>
                {images[key] ? (
                  <img
                    src={images[key]}
                    alt={label}
                    loading="lazy"
                    className="w-full h-28 object-contain rounded-xl bg-slate-900"
                  />
                ) : (
                  <div className="h-24 rounded-xl border border-dashed border-slate-300 flex items-center justify-center text-slate-400">
                    Chưa có ảnh
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Multi-Lane Editor */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
                Danh sách các vết chấm theo từng Lane ({lanes.length} lane)
              </h3>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => addLane('sm')} className="text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 px-3 py-1.5 rounded-xl min-h-[36px] cursor-pointer">
                  + Lane Chất đầu
                </button>
                <button type="button" onClick={() => addLane('reference')} className="text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 px-3 py-1.5 rounded-xl min-h-[36px] cursor-pointer">
                  + Lane Đối chiếu
                </button>
                <button type="button" onClick={() => addLane('reaction')} className="text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-950 border border-teal-200 px-3 py-1.5 rounded-xl min-h-[36px] cursor-pointer">
                  + Lane Mẻ phản ứng
                </button>
                <button type="button" onClick={() => addLane('cospot')} className="text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 px-3 py-1.5 rounded-xl min-h-[36px] cursor-pointer">
                  + Lane Co-spot
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {lanes.map((lane, lIdx) => {
                const isFocused =
                  sharedTlcModalConfig?.focusExperimentId &&
                  lane.experimentId === sharedTlcModalConfig.focusExperimentId;
                return (
                  <div
                    key={lane.id}
                    className={`rounded-2xl border p-3.5 space-y-2.5 text-xs ${
                      isFocused ? 'bg-teal-50/50 border-teal-400' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <span className="sm:col-span-1 font-mono font-extrabold text-slate-700">
                        #{lIdx + 1}
                      </span>
                      <select
                        value={lane.laneType}
                        onChange={(e) => updateLane(lane.id, { laneType: e.target.value })}
                        className="sm:col-span-3 bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold min-h-[38px]"
                      >
                        {SHARED_TLC_LANE_TYPES.map((lt) => (
                          <option key={lt.id} value={lt.id}>
                            {lt.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={lane.label}
                        onChange={(e) => updateLane(lane.id, { label: e.target.value })}
                        placeholder="Nhãn lane (VD: SM, D1-01, Co-spot)..."
                        className="sm:col-span-3 bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold min-h-[38px]"
                      />
                      <select
                        value={lane.experimentId || ''}
                        onChange={(e) => updateLane(lane.id, { experimentId: e.target.value || null })}
                        className="sm:col-span-4 bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 font-mono min-h-[38px]"
                      >
                        <option value="">— Không gắn mẻ riêng (SM/Chuẩn) —</option>
                        {experiments
                          .filter((ex) => !ex.inTrash)
                          .map((ex) => (
                            <option key={ex.id} value={ex.id}>
                              Mẻ: {ex.code} · {ex.title}
                            </option>
                          ))}
                      </select>
                      <div className="sm:col-span-1 flex justify-end">
                        {lanes.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setLanes((prev) => prev.filter((item) => item.id !== lane.id))}
                            className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Spots inside this Lane */}
                    <div className="space-y-1.5 pl-2 border-l-2 border-slate-200">
                      {lane.spots.map((spot) => {
                        const liveRf =
                          spot.distance !== ''
                            ? computeValidatedLaneSpotRf(spot.distance, solventFrontMm)
                            : { rf: spot.rf !== '' ? Number(spot.rf) : null, error: '' };

                        return (
                          <div key={spot.id} className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={spot.label}
                              onChange={(e) => updateSpot(lane.id, spot.id, { label: e.target.value })}
                              placeholder="Tên vết..."
                              className="w-32 bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 min-h-[36px]"
                            />
                            <DecimalInput
                              value={spot.distance}
                              onChange={(e) => {
                                const d = e.target.value;
                                const calc = computeValidatedLaneSpotRf(d, solventFrontMm);
                                updateSpot(lane.id, spot.id, {
                                  distance: d,
                                  rf: calc.rf != null ? calc.rf : ''
                                });
                              }}
                              placeholder="Vết chạy (mm)"
                              className="w-32 bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 font-mono font-bold min-h-[36px]"
                            />
                            <span
                              className={`font-mono tabular-nums font-bold px-2.5 py-1 rounded-lg border ${
                                liveRf.error
                                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                                  : 'bg-teal-50 border-teal-200 text-teal-950'
                              }`}
                            >
                              {liveRf.error
                                ? liveRf.error
                                : liveRf.rf != null && Number.isFinite(liveRf.rf)
                                ? `Rf = ${formatDecimal(liveRf.rf)}`
                                : 'Rf = —'}
                            </span>
                            <select
                              value={spot.role || 'unspecified'}
                              onChange={(e) =>
                                updateSpot(lane.id, spot.id, {
                                  role: e.target.value,
                                  isSelectedForComparison: e.target.value === 'target'
                                })
                              }
                              className="bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 min-h-[36px]"
                            >
                              {SHARED_TLC_SPOT_ROLES.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.label}
                                </option>
                              ))}
                            </select>
                            {lane.spots.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateLane(lane.id, {
                                    spots: lane.spots.filter((s) => s.id !== spot.id)
                                  })
                                }
                                className="text-rose-600 hover:underline px-1 cursor-pointer"
                              >
                                Xóa vết
                              </button>
                            )}
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() =>
                          updateLane(lane.id, {
                            spots: [
                              ...lane.spots,
                              {
                                id: `spot-${crypto.randomUUID()}`,
                                label: `Vết ${lane.spots.length + 1}`,
                                role: 'unspecified',
                                isSelectedForComparison: false,
                                distance: '',
                                rf: ''
                              }
                            ]
                          })
                        }
                        className="text-[11px] font-bold text-teal-800 hover:underline pt-0.5 cursor-pointer"
                      >
                        + Thêm vết trên lane {lane.label}
                      </button>
                    </div>

                    <input
                      type="text"
                      value={lane.notes}
                      onChange={(e) => updateLane(lane.id, { notes: e.target.value })}
                      placeholder={`Nhận xét riêng cho lane ${lane.label} (VD: hết SM, xuất hiện vết chính sáng UV 254)...`}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 min-h-[38px]"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {feedback && (
            <div
              role={feedback.error ? 'alert' : 'status'}
              className={`rounded-2xl p-3.5 text-xs font-bold border flex items-center gap-2 ${
                feedback.error
                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-950'
              }`}
            >
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>{feedback.message}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={closeSharedTlcModal}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-200 min-h-[44px] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={busy || Boolean(uploadingSlot)}
            className="px-5 py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white min-h-[44px] flex items-center gap-1.5 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{busy ? 'Đang lưu...' : 'Lưu bản TLC chung cho các phản ứng'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
