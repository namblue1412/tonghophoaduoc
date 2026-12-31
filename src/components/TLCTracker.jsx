import { canonicalEqual } from '../domain/experiment.js';
import { prepareTlcDownloadImages } from '../services/firebase';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { formatDecimal } from '../domain/display.js';
import { DecimalInput } from './DecimalInput.jsx';
import React, { useState, useRef, useEffect } from 'react';
import {
  FileImage,
  Camera,
  Upload,
  Plus,
  Trash2,
  Maximize2,
  Clock,
  Calendar,
  Layers,
  CheckCircle2,
  X,
  Sun,
  Moon,
  Droplet,
  ChevronRight,
  Pencil,
  Download
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { downloadTlcZip } from '../services/downloads.js';
import { rfValue } from '../domain/chemistry.js';
import { sortReactionTlcNewestFirst } from '../domain/tlcSort.js';
import { usePersistedCollapse } from '../hooks/usePersistedCollapse';
import { CollapseToggleButton } from './CollapseToggleButton';
import { parseDecimal } from './StoichiometryTable';

const toLocalDatetimeInput = (isoStr) => {
  const d = isoStr ? new Date(isoStr) : new Date();
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n) => String(n).padStart(2, '0');
  return `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}T${pad(valid.getHours())}:${pad(valid.getMinutes())}`;
};

const fromLocalDatetimeInput = (localVal, fallbackIso) => {
  if (!localVal) return fallbackIso || new Date().toISOString();
  const parsed = new Date(localVal);
  if (Number.isNaN(parsed.getTime())) return fallbackIso || new Date().toISOString();
  return parsed.toISOString();
};

const formatTlcTimestamp = (isoStr) => {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return d.toLocaleString('vi-VN', { timeZoneName: 'short' });
};

export const TLCTracker = ({
  experimentId,
  experimentCode = '',
  experimentTitle = '',
  autoOpenTrigger = null,
  onAutoOpenHandled,
  tlcList = [],
  onChange,
  currentTimerSeconds = 0
}) => {
  const { uploadImage, openSharedTlcModal, unlinkExperimentFromSharedTlc } = useExperiment();
  const [isMainOpen, , toggleMainOpen] = usePersistedCollapse(experimentId, 'tlc', true);
  const sortedTlcList = sortReactionTlcNewestFirst(tlcList);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPlateId, setEditingPlateId] = useState(null);
  
  // Lightbox state
  const [lightboxData, setLightboxData] = useState(null);

  const [uploading, setUploading] = useState(false);
  const [photoLoadingSlot, setPhotoLoadingSlot] = useState(null);
  const [modalSessionKey, setModalSessionKey] = useState(0);
  const modalSessionRef = useRef(0);
  const savingRef = useRef(false);

  // Form state for adding/editing a TLC plate
  const [newMinute, setNewMinute] = useState('');
  const [captureDatetime, setCaptureDatetime] = useState(() => toLocalDatetimeInput(new Date().toISOString()));
  const [originalTimestamp, setOriginalTimestamp] = useState(null);
  const [isTimestampModified, setIsTimestampModified] = useState(false);
  const [newEluent, setNewEluent] = useState('Hexan : EtOAc (3 : 1)');
  const [selectedStainName, setSelectedStainName] = useState('Vanillin / H2SO4');
  const [customStainName, setCustomStainName] = useState('');
  const [newObservation, setNewObservation] = useState('');
  const [solventFrontCm, setSolventFrontCm] = useState('5.0');
  const [newSpots, setNewSpots] = useState([
    { label: 'Chất tham gia', distCm: '', rf: '' },
    { label: 'Sản phẩm', distCm: '', rf: '' }
  ]);

  // Active slot inside modal: 'uv254' | 'uv365' | 'reagent'
  const [activePhotoSlot, setActivePhotoSlot] = useState('uv254');

  // 3 Photos state: { preview, file }
  const [photo254, setPhoto254] = useState({ preview: null, file: null });
  const [photo365, setPhoto365] = useState({ preview: null, file: null });
  const [photoReagent, setPhotoReagent] = useState({ preview: null, file: null });

  // Active view tab per TLC plate in gallery (keyed by plate id)
  const [activeTabPerPlate, setActiveTabPerPlate] = useState({});

  const COMMON_STAINS = [
    'Vanillin / H2SO4',
    'H2SO4 cồn 10%',
    'KMnO4',
    'Ninhydrin',
    'Dragendorff',
    'Iodine (I2)',
    'PMA (Phosphomolybdic)',
    'FeCl3 5%',
    'Anisaldehyde',
    'Khác (Tự nhập)'
  ];

  const COMMON_ELUENTS = [
    'Hexan : EtOAc (4 : 1)',
    'Hexan : EtOAc (3 : 1)',
    'Hexan : EtOAc (2 : 1)',
    'Hexan : EtOAc (1 : 1)',
    'DCM : MeOH (95 : 5)',
    'DCM : MeOH (9 : 1)',
    'Petroleum Ether : Acetone (5 : 1)'
  ];

  const handleCloseModal = () => {
    modalSessionRef.current += 1;
    setModalSessionKey((k) => k + 1);
    setModalOpen(false);
    setEditingPlateId(null);
    setOriginalTimestamp(null);
    setIsTimestampModified(false);
    setPhotoLoadingSlot(null);
    setUploading(false);
    savingRef.current = false;
    setPhoto254({ preview: null, file: null });
    setPhoto365({ preview: null, file: null });
    setPhotoReagent({ preview: null, file: null });
  };

  // Open Add Modal with 100% isolated clean state & auto-filled current date/time
  const handleOpenAddModal = () => {
    modalSessionRef.current += 1;
    setModalSessionKey((k) => k + 1);
    savingRef.current = false;
    setUploading(false);
    setPhotoLoadingSlot(null);
    setEditingPlateId(null);
    const nowIso = new Date().toISOString();
    setOriginalTimestamp(nowIso);
    setCaptureDatetime(toLocalDatetimeInput(nowIso));
    setIsTimestampModified(false);
    const currentMins = Math.floor(currentTimerSeconds / 60);
    if (currentMins > 0) {
      setNewMinute(String(currentMins));
    } else if (tlcList && tlcList.length > 0) {
      const maxExistingMin = Math.max(...tlcList.map((p) => Number(p.minute) || 0));
      setNewMinute(String(maxExistingMin + 15));
    } else {
      setNewMinute('15');
    }
    setNewObservation('');
    setPhoto254({ preview: null, file: null });
    setPhoto365({ preview: null, file: null });
    setPhotoReagent({ preview: null, file: null });
    setActivePhotoSlot('uv254');
    setCustomStainName('');
    setSelectedStainName('Vanillin / H2SO4');
    setSolventFrontCm('5.0');
    setNewSpots([
      { label: 'Chất tham gia', distCm: '', rf: '' },
      { label: 'Sản phẩm', distCm: '', rf: '' }
    ]);
    setModalOpen(true);
  };

  // Open Edit Modal for an existing TLC plate (preserves original timestamp unless user actively edits it)
  const editSource = useRef(null);
  const handleOpenEditModal = (plate) => {
    editSource.current = plate;
    modalSessionRef.current += 1;
    setModalSessionKey((k) => k + 1);
    savingRef.current = false;
    setUploading(false);
    setPhotoLoadingSlot(null);
    setEditingPlateId(plate.id);
    const existingIso = plate.timestamp || null;
    setOriginalTimestamp(existingIso);
    setCaptureDatetime(existingIso ? toLocalDatetimeInput(existingIso) : '');
    setIsTimestampModified(false);
    setNewMinute(String(plate.minute ?? ''));
    setNewEluent(plate.eluent || 'Hexan : EtOAc (3 : 1)');
    const isStandard = COMMON_STAINS.includes(plate.stainName);
    if (isStandard) {
      setSelectedStainName(plate.stainName);
      setCustomStainName('');
    } else {
      setSelectedStainName('Khác (Tự nhập)');
      setCustomStainName(plate.stainName || '');
    }
    setNewObservation(plate.observations || '');
    setSolventFrontCm(plate.solventFrontCm || '5.0');
    setNewSpots(
      plate.spots?.length
        ? plate.spots.map((s) => ({
            label: s.label || '',
            distCm: String(s.distCm ?? ''),
            rf: String(s.rf ?? '')
          }))
        : [
            { label: 'Chất tham gia', distCm: '', rf: '' },
            { label: 'Sản phẩm', distCm: '', rf: '' }
          ]
    );
    const existing254 = plate.images ? plate.images.uv254 || null : plate.imageUrl || null;
    setPhoto254({ preview: existing254, file: null });
    setPhoto365({ preview: plate.images?.uv365 || null, file: null });
    setPhotoReagent({ preview: plate.images?.reagent || null, file: null });
    setActivePhotoSlot('uv254');
    setModalOpen(true);
  };

  const applySlotPhoto = (slotKey, photoObj) => {
    if (slotKey === 'uv254') setPhoto254(photoObj);
    else if (slotKey === 'uv365') setPhoto365(photoObj);
    else if (slotKey === 'reagent') setPhotoReagent(photoObj);
  };

  // Helper to handle local image selection via native label input (guarded against stale async resolution)
  const handlePhotoSelect = async (e, slotKey) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;

    const sessionAtStart = modalSessionRef.current;
    setPhotoLoadingSlot(slotKey);

    try {
      const processedUrl = await uploadImage(file, 'tlc_plate');
      if (modalSessionRef.current !== sessionAtStart) return;
      if (processedUrl) {
        applySlotPhoto(slotKey, { preview: processedUrl, file: null });
      }
    } catch (err) {
      if (modalSessionRef.current !== sessionAtStart) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (modalSessionRef.current !== sessionAtStart) return;
        applySlotPhoto(slotKey, { preview: reader.result, file });
      };
      reader.readAsDataURL(file);
    } finally {
      if (modalSessionRef.current === sessionAtStart) {
        setPhotoLoadingSlot(null);
      }
    }
  };

  // Add/remove custom Rf spot row
  const addSpotRow = () => {
    setNewSpots([...newSpots, { label: `Vết phụ ${newSpots.length}`, distCm: '', rf: '' }]);
  };

  const removeSpotRow = (idx) => {
    setNewSpots(newSpots.filter((_, i) => i !== idx));
  };

  const handleSolventFrontChange = (rawVal) => {
    const cleaned = rawVal.replace(/[^0-9.,]/g, '');
    setSolventFrontCm(cleaned);
    setNewSpots((prev) => prev.map((spot) => {
      if (String(spot.distCm ?? '').trim() === '') return spot;
      const rf = rfValue(spot.distCm, cleaned);
      return { ...spot, rf: rf == null ? '' : String(rf) };
    }));
  };
  const updateSpotRow = (idx, field, rawVal) => {
    const updated = newSpots.map((s) => ({ ...s }));
    const value = field === 'distCm' || field === 'rf' ? String(rawVal).replace(/[^0-9.,]/g, '') : rawVal;
    updated[idx][field] = value;
    if (field === 'distCm') {
      const rf = value === '' ? null : rfValue(value, solventFrontCm);
      updated[idx].rf = rf == null ? '' : String(rf);
    }
    if (field === 'rf') updated[idx].distCm = ''; // Explicit Rf mode, no contradictory distance.
    setNewSpots(updated);
  };

  // Save or update TLC plate with 3 photos
  const handleSaveTLC = async () => {
    if (savingRef.current || uploading || photoLoadingSlot) return;
    if (!newMinute) {
      alert('Vui lòng nhập thời điểm chấm TLC (phút)');
      return;
    }

    const frontNum = parseFloat(String(solventFrontCm || '').replace(',', '.')) || 0;
    if (newSpots.some((spot) => String(spot.distCm ?? '').trim() !== '') && frontNum <= 0) { alert('Tuyến dung môi phải lớn hơn 0.'); return; }
    const invalidSpot = newSpots.find((s) => {
      const rfVal = parseFloat(String(s.rf || '').replace(',', '.'));
      const distVal = parseFloat(String(s.distCm || '').replace(',', '.'));
      if (!Number.isNaN(rfVal) && (rfVal > 1 || rfVal < 0)) return true;
      if (frontNum > 0 && !Number.isNaN(distVal) && distVal > frontNum) return true;
      return false;
    });
    if (invalidSpot) {
      alert(
        `Cảnh báo vật lý sắc ký: Vết "${invalidSpot.label || 'Chưa đặt tên'}" có Rf = ${invalidSpot.rf || '> 1.00'} (vượt quá tuyến dung môi). Hệ số lưu giữ chuẩn phải nằm trong khoảng 0.00 ≤ Rf ≤ 1.00. Vui lòng kiểm tra lại d(vết) và d(dung môi)!`
      );
      return;
    }

    const targetEditingId = editingPlateId;
    if (targetEditingId && !canonicalEqual(editSource.current, tlcList.find(p=>p.id===targetEditingId))) {
      alert('Bản TLC đã thay đổi hoặc bị xóa trên thiết bị khác. Hãy đối chiếu trước khi sửa.');
      return;
    }
    const saveSession = modalSessionRef.current;
    savingRef.current = true;
    setUploading(true);

    try {
    let url254 = photo254.preview || '';
    if (photo254.file) {
      try {
        url254 = await uploadImage(photo254.file, 'tlc_uv254');
      } catch (err) {
        throw err;
      }
    }

    let url365 = photo365.preview || '';
    if (photo365.file) {
      try {
        url365 = await uploadImage(photo365.file, 'tlc_uv365');
      } catch (err) {
        throw err;
      }
    }

    let urlReagent = photoReagent.preview || '';
    if (photoReagent.file) {
      try {
        urlReagent = await uploadImage(photoReagent.file, 'tlc_reagent');
      } catch (err) {
        throw err;
      }
    }

    if (modalSessionRef.current !== saveSession) return;
    const minNum = Number(String(newMinute).replace(',', '.'));
    if (!Number.isFinite(minNum) || minNum < 0) { alert('Phút phản ứng phải là số không âm.'); setUploading(false); savingRef.current = false; return; }
    const hours = Math.floor(minNum / 60);
    const mins = minNum % 60;
    let formattedTime = `${minNum} phút`;
    if (hours > 0) {
      formattedTime = mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    }

    const finalStain = selectedStainName === 'Khác (Tự nhập)'
      ? (customStainName.trim() || 'Thuốc thử hiện màu')
      : selectedStainName;

    const resolvedTimestamp = isTimestampModified
      ? fromLocalDatetimeInput(captureDatetime, originalTimestamp)
      : (targetEditingId ? originalTimestamp : (originalTimestamp || new Date().toISOString()));

    const platePayload = {
      minute: minNum,
      timeFormatted: formattedTime,
      timestamp: resolvedTimestamp,
      eluent: newEluent,
      stainName: finalStain,
      solventFrontCm: solventFrontCm || '',
      images: {
        uv254: url254 || null,
        uv365: url365 || null,
        reagent: urlReagent || null
      },
      imageUrl: url254 || '',
      spots: newSpots.filter((s) => String(s.rf ?? '').trim() !== '' || s.label.trim() !== ''),
      observations: newObservation || 'Theo dõi tiến trình phản ứng'
    };

    const currentList = Array.isArray(tlcList) ? tlcList : [];
    let updatedList;
    if (targetEditingId) {
      updatedList = currentList.map((p) =>
        p.id === targetEditingId
          ? {
              ...p,
              ...platePayload,
              timestamp: isTimestampModified ? resolvedTimestamp : (p.timestamp || resolvedTimestamp)
            }
          : p
      );
    } else {
      const newPlate = {
        id: `tlc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ...platePayload
      };
      updatedList = [...currentList, newPlate];
    }

    updatedList.sort((a, b) => (a.minute || 0) - (b.minute || 0));
    const saved = await onChange(updatedList);
    if (!saved?.success) { alert(saved?.error?.message || 'Chưa lưu được TLC; bản nháp được giữ.'); setUploading(false); savingRef.current = false; return; }
    if (modalSessionRef.current === saveSession) handleCloseModal();
    } catch (error) {
      if (modalSessionRef.current === saveSession) alert(error.message || 'Không lưu được TLC.');
    } finally {
      if (modalSessionRef.current === saveSession) { savingRef.current = false; setUploading(false); }
    }
  };

  // Auto-open Add TLC Modal when launched in 1 tap from "Hôm nay ở lab"
  const handleOpenAddModalRef = useRef();
  useEffect(() => {
    if (!autoOpenTrigger) return;
    handleOpenAddModalRef.current?.();
    onAutoOpenHandled?.();
  }, [autoOpenTrigger]);

  // Keyboard shortcut handlers: Esc to close, Enter to save
  const handleSaveTLCRef = useRef();
  handleSaveTLCRef.current = handleSaveTLC;
  handleOpenAddModalRef.current = handleOpenAddModal;

  useDialogKeys({
    active: modalOpen || !!lightboxData,
    onClose: () => lightboxData ? setLightboxData(null) : handleCloseModal(),
    onConfirm: lightboxData ? undefined : () => handleSaveTLCRef.current?.(),
    busy: uploading || !!photoLoadingSlot
  });

  // Lock background document scroll when modal is open so iOS virtual keyboard never shifts caret outside input boxes
  useEffect(() => {
    if (!modalOpen && !lightboxData) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [modalOpen, lightboxData]);

  // Delete TLC plate
  const handleDeletePlate = async (id) => {
    if (window.confirm('Xóa bản mỏng TLC này?')) {
      const result = await onChange(tlcList.filter(p => p.id !== id), {allowedDeletes:[id]});
      if (!result?.success) alert(result?.error?.message || 'Chưa xóa được bản TLC.');
    }
  };

  // Synchronous Base64 DataURL -> Blob & File converter (preserves browser user-gesture activation for multi-file download!)
  const dataUrlToFileSync = (dataUrl, fileName) => {
    const parts = dataUrl.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(parts[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    const blob = new Blob([u8arr], { type: mime });
    const file = new File([blob], fileName, { type: mime });
    return { blob, file };
  };

  // Auto-download all uploaded photos (up to 3 images: UV 254, UV 365, Reagent) of a TLC plate at once
  const handleDownloadPlateImages = async (plate) => {
    try { await downloadTlcZip(plate.images || { uv254: plate.imageUrl }, `TLC_${plate.id}`, { timestamp: plate.timestamp, eluent: plate.eluent, spots: plate.spots }, prepareTlcDownloadImages); }
    catch (error) { alert(error.message); }
  };

  // Open Lightbox
  const openLightbox = (plate, type) => {
    const images = {
      uv254: plate.images ? plate.images.uv254 || null : plate.imageUrl || null,
      uv365: plate.images?.uv365 || null,
      reagent: plate.images?.reagent || null,
    };
    setLightboxData({
      images,
      activeType: type,
      plateId: plate.id,
      title: plate.timeFormatted || `${formatDecimal(plate.minute)} phút`,
      timestampLabel: formatTlcTimestamp(plate.timestamp),
      stainName: plate.stainName || 'Thuốc thử',
      eluent: plate.eluent
    });
  };

  return (
    <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden card-print">
      <button type="button" className="no-print min-h-[44px] px-4 text-teal-800 font-bold" onClick={()=>openSharedTlcModal({selectedIds:[experimentId],focusExperimentId:experimentId})}>+ TLC chung nhiều mẻ</button>
      {/* Header */}
      <div className="bg-slate-900 border-b border-slate-800 text-white p-3.5 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div
          onClick={toggleMainOpen}
          className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0 flex-1 cursor-pointer select-none"
        >
          <div className="p-2 sm:p-2.5 bg-sky-600 rounded-2xl shadow-md text-white flex-shrink-0 mt-0.5 sm:mt-0">
            <Layers className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="text-sm sm:text-lg font-bold text-white leading-snug">
                3. Sắc Ký Lớp Mỏng
              </h2>
              <span className="text-[11px] sm:text-xs bg-sky-500/20 text-sky-300 border border-sky-400/40 px-2 py-0.5 rounded-full font-mono tabular-nums font-semibold whitespace-nowrap flex-shrink-0">
                {sortedTlcList.length} bản mỏng
              </span>
              {sortedTlcList.length > 1 && (
                <span className="text-[11px] bg-slate-800 text-slate-300 border border-slate-700 px-2 py-0.5 rounded-full font-medium whitespace-nowrap flex-shrink-0">
                  Mới nhất ➔ Cũ nhất
                </span>
              )}
            </div>
            <p className="text-[11px] sm:text-xs text-slate-300 mt-0.5 line-clamp-1 sm:line-clamp-none">
              Theo dõi tiến trình phản ứng (UV 254 nm, UV 365 nm, Thuốc thử)
            </p>
          </div>
        </div>

        {/* Add TLC Button + Collapse Toggle */}
        <div className="flex items-center gap-2 no-print flex-shrink-0 ml-auto">
          {isMainOpen && (
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="hidden sm:flex bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-xs sm:text-sm font-bold px-4 py-2.5 rounded-2xl items-center justify-center gap-2 transition-all shadow-md cursor-pointer min-h-[44px]"
            >
              <Camera className="w-4 h-4" />
              <span>+ Thêm Bản Mỏng TLC</span>
            </button>
          )}

          <CollapseToggleButton
            isOpen={isMainOpen}
            onToggle={toggleMainOpen}
            controlsId="panel-tlc"
            label="Mục 3. Sắc Ký Lớp Mỏng"
            variant="dark"
          />
        </div>

        {isMainOpen && (
          <button
            type="button"
            onClick={handleOpenAddModal}
            className="flex sm:hidden bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-xs font-bold px-4 py-3 rounded-2xl items-center justify-center gap-2 transition-all shadow-md cursor-pointer no-print min-h-[48px] w-full"
          >
            <Camera className="w-4 h-4" />
            <span>+ Thêm Bản Mỏng TLC</span>
          </button>
        )}
      </div>

      {/* Timeline Gallery (Sorted Newest -> Oldest) */}
      {isMainOpen && (
      <div id="panel-tlc" className="p-4 sm:p-6">
        {sortedTlcList.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {sortedTlcList.map((plate, displayIndex) => {
              const isNewestPlate = displayIndex === 0 && sortedTlcList.length > 1;
              const img254 = plate.images ? plate.images.uv254 || null : plate.imageUrl || null;
              const img365 = plate.images?.uv365 || null;
              const imgReagent = plate.images?.reagent || null;
              const defaultTab = img254 ? 'uv254' : img365 ? 'uv365' : imgReagent ? 'reagent' : 'uv254';
              const currentTab = activeTabPerPlate[plate.id] || defaultTab;
              const stainLabel = plate.stainName || 'Thuốc thử';

              let activeImg = null;
              if (currentTab === 'uv254') activeImg = img254;
              else if (currentTab === 'uv365') activeImg = img365;
              else if (currentTab === 'reagent') activeImg = imgReagent;

              return (
                <div
                  key={plate.id}
                  className="bg-slate-50 rounded-3xl border border-slate-200 overflow-hidden hover:shadow-md transition-all flex flex-col justify-between"
                >
                  {/* Plate Header Bar */}
                  <div className="p-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="bg-indigo-600 text-white text-xs font-bold px-2.5 py-1 rounded-xl font-mono tabular-nums flex items-center gap-1 shadow-sm flex-shrink-0">
                        <Clock className="w-3.5 h-3.5" /> {plate.timeFormatted || `${formatDecimal(plate.minute)}m`}
                      </span>
                      {isNewestPlate && (
                        <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-lg flex-shrink-0">
                          Mới nhất
                        </span>
                      )}
                      {plate.timestamp && (
                        <span
                          className="text-[11px] text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-lg font-mono tabular-nums flex items-center gap-1 whitespace-nowrap"
                          title="Giờ & ngày chụp bản sắc ký"
                        >
                          <Calendar className="w-3 h-3 text-indigo-500 flex-shrink-0" />
                          <span>{formatTlcTimestamp(plate.timestamp)}</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 no-print">
                      <button
                        type="button"
                        onClick={() => handleDownloadPlateImages(plate)}
                        className="text-slate-500 hover:text-indigo-600 p-2 rounded-xl hover:bg-indigo-50 transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                        title="Tải tất cả ảnh sắc ký của bản mỏng này"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => plate.isSharedPlate ? openSharedTlcModal({existingPlate:plate,focusExperimentId:experimentId}) : handleOpenEditModal(plate)}
                        className="text-slate-500 hover:text-teal-700 p-2 rounded-xl hover:bg-teal-50 transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                        title="Chỉnh sửa thông tin bản mỏng"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={async() => {
                          if (!plate.isSharedPlate) return handleDeletePlate(plate.id);
                          if (!confirm('Gỡ TLC chung khỏi mẻ này?')) return;
                          const results = await unlinkExperimentFromSharedTlc(plate.sharedTlcId || plate.id,experimentId);
                          if (!results.length || results.some(r=>!r?.success)) alert('Chưa gỡ được đầy đủ liên kết TLC.');
                          else if (results.some(r=>r.pending)) alert('Chờ đồng bộ');
                        }}
                        className="text-slate-500 hover:text-rose-700 p-2 rounded-xl hover:bg-rose-50 transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                        title={plate.isSharedPlate?"Gỡ khỏi mẻ":"Xóa bản mỏng này"}
                      >
                        {plate.isSharedPlate ? "Gỡ" : <Trash2 className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* 3 Photos Tab Selector */}
                  <div className="bg-slate-900 p-1.5 flex items-center gap-1 border-b border-slate-800">
                    <button
                      type="button"
                      onClick={() => setActiveTabPerPlate({ ...activeTabPerPlate, [plate.id]: 'uv254' })}
                      className={`flex-1 py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[40px] ${
                        currentTab === 'uv254'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5" />
                      <span>UV 254</span>
                      {img254 && <span className="w-1.5 h-1.5 rounded-full bg-emerald-300"></span>}
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTabPerPlate({ ...activeTabPerPlate, [plate.id]: 'uv365' })}
                      className={`flex-1 py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[40px] ${
                        currentTab === 'uv365'
                          ? 'bg-violet-600 text-white shadow-xs'
                          : 'text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <Moon className="w-3.5 h-3.5" />
                      <span>UV 365</span>
                      {img365 && <span className="w-1.5 h-1.5 rounded-full bg-violet-300"></span>}
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTabPerPlate({ ...activeTabPerPlate, [plate.id]: 'reagent' })}
                      className={`flex-1 py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[40px] truncate ${
                        currentTab === 'reagent'
                          ? 'bg-amber-500 text-amber-950 shadow-xs'
                          : 'text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <Droplet className="w-3.5 h-3.5 flex-shrink-0" />
                      <span className="truncate">Thuốc thử</span>
                      {imgReagent && <span className="w-1.5 h-1.5 rounded-full bg-amber-300 flex-shrink-0"></span>}
                    </button>
                  </div>

                  {/* Active Photo Main Display with Tap to Zoom */}
                  <div className="relative bg-slate-950 aspect-[4/3] flex items-center justify-center overflow-hidden">
                    {activeImg ? (
                      <img
                        src={activeImg}
                        alt={`TLC ${currentTab}`}
                        className="w-full h-full object-contain cursor-pointer active:scale-95 transition-transform"
                        onClick={() => openLightbox(plate, currentTab)}
                      />
                    ) : (
                      <div className="text-center p-6 text-slate-500">
                        <FileImage className="w-12 h-12 mx-auto mb-2 opacity-40" />
                        <span className="text-xs text-slate-400">
                          Chưa có ảnh {currentTab === 'uv254' ? 'UV 254 nm' : currentTab === 'uv365' ? 'UV 365 nm' : `Thuốc thử (${stainLabel})`}
                        </span>
                      </div>
                    )}

                    {/* Active Type Floating Badge */}
                    <div className="absolute top-2 left-2 pointer-events-none">
                      {currentTab === 'uv254' && (
                        <span className="bg-emerald-950/80 text-emerald-300 border border-emerald-500/50 text-[10px] font-mono font-bold px-2 py-0.5 rounded-md backdrop-blur-sm">
                          UV 254 nm (Tắt huỳnh quang)
                        </span>
                      )}
                      {currentTab === 'uv365' && (
                        <span className="bg-violet-950/80 text-violet-300 border border-violet-500/50 text-[10px] font-mono font-bold px-2 py-0.5 rounded-md backdrop-blur-sm">
                          UV 365 nm (Phát huỳnh quang)
                        </span>
                      )}
                      {currentTab === 'reagent' && (
                        <span className="bg-amber-950/80 text-amber-300 border border-amber-500/50 text-[10px] font-mono font-bold px-2 py-0.5 rounded-md backdrop-blur-sm">
                          {stainLabel}
                        </span>
                      )}
                    </div>

                    {/* Floating Zoom & Download Actions */}
                    {activeImg && (
                      <div className="absolute bottom-2 right-2 flex items-center gap-1.5 no-print">
                        <button
                          type="button"
                          onClick={() => handleDownloadPlateImages(plate)}
                          className="p-2.5 bg-slate-900/80 hover:bg-slate-900 text-white rounded-xl backdrop-blur-sm min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer transition-colors"
                          title="Tải tất cả ảnh sắc ký của bản mỏng này"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openLightbox(plate, currentTab)}
                          className="p-2.5 bg-slate-900/80 hover:bg-slate-900 text-white rounded-xl backdrop-blur-sm min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer transition-colors"
                          title="Phóng to ảnh"
                        >
                          <Maximize2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 3 Mini Thumbnails Strip */}
                  <div className="bg-slate-900 px-3 py-2 border-t border-slate-800 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTabPerPlate({ ...activeTabPerPlate, [plate.id]: 'uv254' })}
                      className={`relative w-12 h-12 rounded-xl overflow-hidden border flex items-center justify-center transition-all ${
                        currentTab === 'uv254' ? 'ring-2 ring-emerald-400 border-transparent' : 'border-slate-700 opacity-60'
                      }`}
                    >
                      {img254 ? (
                        <img src={img254} alt="254" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[10px] font-bold text-slate-500">254</span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTabPerPlate({ ...activeTabPerPlate, [plate.id]: 'uv365' })}
                      className={`relative w-12 h-12 rounded-xl overflow-hidden border flex items-center justify-center transition-all ${
                        currentTab === 'uv365' ? 'ring-2 ring-violet-400 border-transparent' : 'border-slate-700 opacity-60'
                      }`}
                    >
                      {img365 ? (
                        <img src={img365} alt="365" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[10px] font-bold text-slate-500">365</span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTabPerPlate({ ...activeTabPerPlate, [plate.id]: 'reagent' })}
                      className={`relative w-12 h-12 rounded-xl overflow-hidden border flex items-center justify-center transition-all ${
                        currentTab === 'reagent' ? 'ring-2 ring-amber-400 border-transparent' : 'border-slate-700 opacity-60'
                      }`}
                    >
                      {imgReagent ? (
                        <img src={imgReagent} alt="Thuốc thử" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[10px] font-bold text-slate-500">Thuốc</span>
                      )}
                    </button>

                    <div className="ml-auto text-xs text-slate-400 truncate">
                      Hệ: <span className="font-mono text-slate-200 font-bold">{plate.eluent || '3:1'}</span>
                    </div>
                  </div>

                  {/* Details Card */}
                  <div className="p-4 space-y-3 bg-white">
                    {/* Rf Spots Table */}
                    {plate.isSharedPlate && <div className="p-3 bg-teal-50 text-teal-900 rounded-xl text-sm">
                      <strong>TLC chung</strong>
                      {Object.values(plate.lanes || {}).map(lane=><p key={lane.id} className={lane.experimentId===experimentId?'font-bold':''}>
                        {lane.label} · {lane.experimentCode} · Rf {Object.values(lane.spots || {}).map(v=>v.rf==null?'—':formatDecimal(v.rf)).join(' / ')} {lane.notes}
                      </p>)}
                    </div>}
                    {plate.spots && plate.spots.length > 0 && (
                      <div className="bg-slate-50 rounded-2xl p-2.5 border border-slate-200 space-y-1">
                        {plate.spots.map((spot, spIdx) => (
                          <div key={spIdx} className="flex items-center justify-between text-xs">
                            <span className="text-slate-600 font-medium truncate pr-2">{spot.label}:</span>
                            <span className="font-mono font-bold text-indigo-700 bg-white px-2 py-0.5 rounded-lg border border-slate-200">
                              Rf = {formatDecimal(spot.rf)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Observations */}
                    <div className="text-xs text-slate-700 bg-amber-50/70 p-3 rounded-2xl border border-amber-200/70">
                      <strong className="text-amber-900 block mb-0.5">Nhận xét:</strong>
                      {plate.observations || 'Tiến trình bình thường.'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-3xl bg-slate-50/50">
            <Layers className="w-14 h-14 mx-auto text-indigo-300 mb-3" />
            <h4 className="text-base font-bold text-slate-800 mb-1">Chưa có bản mỏng TLC nào</h4>
            <p className="text-xs text-slate-500 max-w-sm mx-auto mb-4">
              Nhấn nút bên dưới để mở Camera điện thoại chụp 3 ảnh (UV 254, UV 365 và 1 thuốc thử hiện màu).
            </p>
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold px-6 py-3 rounded-2xl inline-flex items-center gap-2 shadow-md min-h-[48px]"
            >
              <Camera className="w-4 h-4" />
              <span>Chụp bản mỏng TLC 3 ảnh</span>
            </button>
          </div>
        )}
      </div>
      )}

      {/* ADD TLC MODAL - FULL SCREEN MOBILE SHEET DIALOG WITH SMOOTH TOUCH SCROLL */}
      {modalOpen && (
        <div className="fixed inset-0 z-[100] modal-safe-top flex flex-col sm:items-center sm:justify-center">
          <div
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm"
            onClick={handleCloseModal}
          />
          <div className="relative z-10 bg-white w-full flex-1 sm:flex-initial sm:h-auto sm:max-h-[90vh] sm:max-w-xl rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
            {/* Modal Header with Mandatory Reaction Code Ribbon */}
            <div className="bg-slate-900 text-white px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2.5 flex-shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 bg-sky-600 text-white rounded-xl flex-shrink-0">
                  <Camera className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  {experimentCode && (
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="font-mono tabular-nums text-xs font-extrabold bg-teal-500 text-slate-950 px-2 py-0.5 rounded-md flex-shrink-0">
                        {experimentCode}
                      </span>
                      {experimentTitle && (
                        <span className="text-[11px] text-teal-200 font-medium truncate">
                          {experimentTitle}
                        </span>
                      )}
                    </div>
                  )}
                  <h3 className="font-bold text-sm sm:text-base text-white truncate">
                    {editingPlateId ? 'Chỉnh Sửa Bản Mỏng TLC' : 'Thêm Bản Mỏng TLC Phản Ứng'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseModal}
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white px-3 py-2 rounded-xl min-h-[44px] flex items-center gap-1 font-bold text-xs cursor-pointer flex-shrink-0"
                title="Đóng (Esc)"
              >
                <span>Đóng</span>
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4">
              {/* Time Point, Capture Date/Time & Eluent */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Thời điểm phản ứng (phút):
                  </label>
                  <div className="flex items-center gap-1.5">
                    <DecimalInput
                      type="text"
                      inputMode="decimal"
                      value={newMinute}
                      onChange={(e) => setNewMinute(e.target.value.replace(/[^0-9.,-]/g, ''))}
                      placeholder="30"
                      spellCheck={false}
                      autoCorrect="off"
                      className="w-full h-11 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm leading-normal font-mono font-bold focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setNewMinute(String(Math.floor(currentTimerSeconds / 60)))}
                      className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-2 rounded-xl border border-indigo-200 text-xs font-bold whitespace-nowrap h-11 cursor-pointer"
                      title="Lấy số phút từ đồng hồ đang chạy"
                    >
                      Đồng bộ ({Math.floor(currentTimerSeconds / 60)}p)
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700">
                      Giờ & Ngày chụp sắc ký:
                    </label>
                    {editingPlateId && !isTimestampModified && (
                      <span className="text-[10px] font-medium text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                        Giữ giờ gốc
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="datetime-local"
                      value={captureDatetime}
                      onInput={(e) => {
                        setCaptureDatetime(e.currentTarget.value);
                        setIsTimestampModified(true);
                      }}
                      onChange={(e) => {
                        setCaptureDatetime(e.target.value);
                        setIsTimestampModified(true);
                      }}
                      className="w-full h-11 bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2 text-xs sm:text-sm leading-normal font-mono font-semibold text-slate-800 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nowIso = new Date().toISOString();
                        setCaptureDatetime(toLocalDatetimeInput(nowIso));
                        setIsTimestampModified(true);
                      }}
                      className="bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 px-2.5 py-2 rounded-xl border border-slate-300 text-[11px] font-bold whitespace-nowrap h-11 cursor-pointer"
                      title="Cập nhật sang giờ & ngày hiện tại"
                    >
                      Hiện tại
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Hệ dung môi:
                  </label>
                  <input
                    type="text"
                    value={newEluent}
                    onChange={(e) => setNewEluent(e.target.value)}
                    placeholder="Hexan : EtOAc (3 : 1)"
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="off"
                    className="w-full h-11 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm leading-normal font-mono focus:outline-none"
                  />
                  <div className="flex items-center gap-1 overflow-x-auto pt-1.5 pb-0.5 no-scrollbar">
                    {COMMON_ELUENTS.map((el) => (
                      <button
                        key={el}
                        type="button"
                        onClick={() => setNewEluent(el)}
                        className="text-[10px] bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-lg whitespace-nowrap flex-shrink-0 cursor-pointer"
                      >
                        {el}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 3 Photo Slots Switcher (Tabs) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Chọn Ảnh Cần Nạp / Chụp:
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1.5 rounded-2xl">
                  <button
                    type="button"
                    onClick={() => setActivePhotoSlot('uv254')}
                    className={`py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] ${
                      activePhotoSlot === 'uv254'
                        ? 'bg-emerald-600 text-white shadow-md'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    <span>1. UV 254</span>
                    {photo254.preview && <span className="w-2 h-2 rounded-full bg-emerald-300"></span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePhotoSlot('uv365')}
                    className={`py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] ${
                      activePhotoSlot === 'uv365'
                        ? 'bg-violet-600 text-white shadow-md'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" />
                    <span>2. UV 365</span>
                    {photo365.preview && <span className="w-2 h-2 rounded-full bg-violet-300"></span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePhotoSlot('reagent')}
                    className={`py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] truncate ${
                      activePhotoSlot === 'reagent'
                        ? 'bg-amber-600 text-white shadow-md'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <Droplet className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">3. Thuốc Thử</span>
                    {photoReagent.preview && <span className="w-2 h-2 rounded-full bg-amber-300 flex-shrink-0"></span>}
                  </button>
                </div>

                {/* ACTIVE PHOTO SLOT INTERACTIVE CARD */}
                <div className="bg-slate-900 rounded-3xl p-4 text-white border border-slate-800 space-y-3">
                  {/* Slot Title Banner */}
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold flex items-center gap-2">
                      {activePhotoSlot === 'uv254' && (
                        <>
                          <Sun className="w-4 h-4 text-emerald-400" />
                          <span className="text-emerald-400">1. Đèn UV 254 nm</span>
                        </>
                      )}
                      {activePhotoSlot === 'uv365' && (
                        <>
                          <Moon className="w-4 h-4 text-violet-400" />
                          <span className="text-violet-400">2. Đèn UV 365 nm</span>
                        </>
                      )}
                      {activePhotoSlot === 'reagent' && (
                        <>
                          <Droplet className="w-4 h-4 text-amber-400" />
                          <span className="text-amber-400">3. Hiện màu bằng Thuốc Thử</span>
                        </>
                      )}
                    </span>

                    {/* Clear Button if preview exists */}
                    {((activePhotoSlot === 'uv254' && photo254.preview) ||
                      (activePhotoSlot === 'uv365' && photo365.preview) ||
                      (activePhotoSlot === 'reagent' && photoReagent.preview)) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (activePhotoSlot === 'uv254') setPhoto254({ preview: null, file: null });
                          if (activePhotoSlot === 'uv365') setPhoto365({ preview: null, file: null });
                          if (activePhotoSlot === 'reagent') setPhotoReagent({ preview: null, file: null });
                        }}
                        className="text-xs text-rose-400 hover:text-rose-300 font-semibold flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Xóa ảnh
                      </button>
                    )}
                  </div>

                  {/* Photo Preview Box */}
                  <div className="relative aspect-[4/3] bg-black/80 rounded-2xl overflow-hidden border border-slate-800 flex items-center justify-center">
                    {photoLoadingSlot === activePhotoSlot ? (
                      <div className="text-center p-6 text-indigo-300">
                        <Camera className="w-10 h-10 mx-auto mb-2 animate-pulse text-indigo-400" />
                        <p className="text-xs font-bold">Đang xử lý & nén ảnh sắc ký...</p>
                      </div>
                    ) : (
                      <>
                        {activePhotoSlot === 'uv254' && photo254.preview && (
                          <img src={photo254.preview} alt="UV 254" className="w-full h-full object-contain" />
                        )}
                        {activePhotoSlot === 'uv365' && photo365.preview && (
                          <img src={photo365.preview} alt="UV 365" className="w-full h-full object-contain" />
                        )}
                        {activePhotoSlot === 'reagent' && photoReagent.preview && (
                          <img src={photoReagent.preview} alt="Thuốc thử" className="w-full h-full object-contain" />
                        )}

                        {/* Placeholder when no photo taken */}
                        {!((activePhotoSlot === 'uv254' && photo254.preview) ||
                          (activePhotoSlot === 'uv365' && photo365.preview) ||
                          (activePhotoSlot === 'reagent' && photoReagent.preview)) && (
                          <div className="text-center p-6 text-slate-400">
                            <Camera className="w-10 h-10 mx-auto mb-2 opacity-50 text-indigo-400" />
                            <p className="text-xs font-medium">Chưa có ảnh cho vị trí này</p>
                            <p className="text-[11px] text-slate-500 mt-0.5">Nhấn một trong 2 nút bên dưới để chụp hoặc tải</p>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* NATIVE LABEL CAMERA & GALLERY BUTTONS (100% RELIABLE ON MOBILE) */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {/* CAMERA BUTTON: Native Label with capture="environment" */}
                    <label className="bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-bold py-3.5 px-3 rounded-2xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-md select-none touch-manipulation min-h-[50px]">
                      <Camera className="w-5 h-5 flex-shrink-0" />
                      <span>Mở Camera Chụp</span>
                      <input
                        key={`cam-${modalSessionKey}-${activePhotoSlot}`}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={(e) => handlePhotoSelect(e, activePhotoSlot)}
                        className="sr-only"
                      />
                    </label>

                    {/* GALLERY BUTTON: Native Label without capture */}
                    <label className="bg-slate-800 hover:bg-slate-700 active:bg-slate-900 text-slate-200 font-bold py-3.5 px-3 rounded-2xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm select-none touch-manipulation min-h-[50px] border border-slate-700">
                      <Upload className="w-5 h-5 flex-shrink-0" />
                      <span>Chọn Từ Thư Viện</span>
                      <input
                        key={`gal-${modalSessionKey}-${activePhotoSlot}`}
                        type="file"
                        accept="image/*"
                        onChange={(e) => handlePhotoSelect(e, activePhotoSlot)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>

                {/* Staining Reagent Picker (when reagent slot is selected or always visible) */}
                <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-2">
                  <label className="text-xs font-bold text-slate-800 block">
                    Tên thuốc thử hiện màu đã dùng:
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {COMMON_STAINS.map((stain) => (
                      <button
                        key={stain}
                        type="button"
                        onClick={() => setSelectedStainName(stain)}
                        className={`text-xs px-2.5 py-1.5 rounded-xl font-medium transition-all ${
                          selectedStainName === stain
                            ? 'bg-amber-500 text-amber-950 font-bold shadow-xs'
                            : 'bg-white text-slate-700 border border-slate-300'
                        }`}
                      >
                        {stain}
                      </button>
                    ))}
                  </div>

                  {selectedStainName === 'Khác (Tự nhập)' && (
                    <input
                      type="text"
                      value={customStainName}
                      onChange={(e) => setCustomStainName(e.target.value)}
                      placeholder="Nhập tên thuốc thử..."
                      spellCheck={false}
                      autoCorrect="off"
                      className="w-full h-11 bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm leading-normal focus:outline-none"
                    />
                  )}
                </div>
              </div>

              {/* Rf Spots Table with Automatic Ruler Calculator (Rf = d_vet / d_dm) */}
              <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="text-xs font-bold text-slate-800 block">
                      Hệ số lưu giữ Rf (Nhập trực tiếp hoặc đo thước cm):
                    </label>
                    <span className="text-[11px] text-slate-500">
                      Nếu nhập d(vết) và tuyến dung môi d(dm), phần mềm tự chia Rf = d(vết)/d(dm)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1 bg-white px-2.5 py-1 rounded-xl border border-slate-300">
                      <span className="text-[11px] font-semibold text-slate-600">d(dm):</span>
                      <DecimalInput
                        type="text"
                        inputMode="decimal"
                        value={solventFrontCm}
                        onChange={(e) => handleSolventFrontChange(e.target.value)}
                        placeholder="5.0"
                        spellCheck={false}
                        autoCorrect="off"
                        className="w-12 h-8 text-center font-mono font-bold text-xs leading-normal text-teal-800 focus:outline-none"
                      />
                      <span className="text-[11px] font-mono text-slate-400">cm</span>
                    </div>
                    <button
                      type="button"
                      onClick={addSpotRow}
                      className="text-xs bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 px-2.5 py-1.5 rounded-xl font-bold flex items-center gap-1 min-h-[34px] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Thêm vết
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {newSpots.map((spot, idx) => {
                    const frontVal = parseFloat(String(solventFrontCm || '').replace(',', '.')) || 0;
                    const distVal = parseFloat(String(spot.distCm || '').replace(',', '.')) || 0;
                    const rfVal = parseFloat(String(spot.rf || '').replace(',', '.'));
                    const isInvalidRf =
                      (!Number.isNaN(rfVal) && (rfVal > 1 || rfVal < 0)) ||
                      (frontVal > 0 && distVal > frontVal);
                    return (
                      <div key={idx} className="space-y-1">
                        <div
                          className={`flex flex-wrap sm:flex-nowrap items-center gap-2 p-2 rounded-xl border transition-colors ${
                            isInvalidRf
                              ? 'bg-rose-50/70 border-rose-300'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          <input
                            type="text"
                            value={spot.label}
                            onChange={(e) => updateSpotRow(idx, 'label', e.target.value)}
                            placeholder="Tên vết (VD: Chất tham gia, Sản phẩm...)"
                            spellCheck={false}
                            autoCorrect="off"
                            className="flex-1 min-w-[130px] h-10 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs sm:text-sm leading-normal font-medium focus:outline-none"
                          />
                          <div className="flex items-center gap-1.5 w-full sm:w-auto justify-end">
                            <div className="flex items-center gap-1">
                              <span className="text-[11px] font-mono text-slate-500">d(vết):</span>
                              <DecimalInput
                                type="text"
                                inputMode="decimal"
                                value={spot.distCm || ''}
                                onChange={(e) => updateSpotRow(idx, 'distCm', e.target.value)}
                                placeholder="cm"
                                spellCheck={false}
                                autoCorrect="off"
                                title="Khoảng cách vết chạy (cm) để tự chia Rf"
                                className={`w-14 h-10 rounded-lg px-2 py-1.5 text-xs leading-normal font-mono text-center focus:outline-none border ${
                                  frontVal > 0 && distVal > frontVal
                                    ? 'bg-rose-100 border-rose-400 text-rose-800 font-bold'
                                    : 'bg-slate-50 border-slate-200'
                                }`}
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-[11px] font-mono font-bold text-indigo-700">Rf:</span>
                              <DecimalInput
                                type="text"
                                inputMode="decimal"
                                value={spot.rf}
                                onChange={(e) => updateSpotRow(idx, 'rf', e.target.value)}
                                placeholder="0.45"
                                spellCheck={false}
                                autoCorrect="off"
                                className={`w-16 h-10 rounded-lg px-2 py-1.5 text-xs sm:text-sm leading-normal font-mono font-bold text-center focus:outline-none border ${
                                  isInvalidRf
                                    ? 'bg-rose-100 border-rose-400 text-rose-800'
                                    : 'bg-indigo-50/60 border-indigo-200 text-indigo-800'
                                }`}
                              />
                            </div>
                            {newSpots.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeSpotRow(idx)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 min-h-[38px] cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                        {isInvalidRf && (
                          <p className="text-[11px] font-bold text-rose-600 px-2">
                            ⚠ Rf = {formatDecimal(spot.rf, '> 1,00000')} vượt giới hạn vật lý (0.00 ≤ Rf ≤ 1.00): Khoảng cách vết chạy không thể lớn hơn tuyến dung môi!
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Observation Notes */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Nhận xét phản ứng:
                </label>
                <textarea
                  rows="2"
                  value={newObservation}
                  onChange={(e) => setNewObservation(e.target.value)}
                  placeholder="VD: Hết sạch chất tham gia, xuất hiện vết sản phẩm chính Rf 0.22..."
                  className="w-full bg-slate-50 border border-slate-300 focus:border-indigo-500 rounded-xl p-3 text-xs sm:text-sm focus:outline-none min-h-[48px]"
                ></textarea>
              </div>
            </div>

            {/* Modal Fixed Footer */}
            <div className="p-4 pb-safe border-t border-slate-100 flex items-center justify-end gap-2 bg-white flex-shrink-0">
              <button
                type="button"
                onClick={handleCloseModal}
                className="px-4 py-3 rounded-2xl text-xs sm:text-sm text-slate-600 hover:bg-slate-100 font-semibold min-h-[48px] cursor-pointer"
              >
                Hủy (Esc)
              </button>
              <button
                type="button"
                onClick={handleSaveTLC}
                disabled={uploading || Boolean(photoLoadingSlot)}
                className="px-6 py-3 rounded-2xl text-xs sm:text-sm bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md min-h-[48px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {photoLoadingSlot
                  ? 'Đang nạp ảnh...'
                  : uploading
                    ? 'Đang lưu...'
                    : editingPlateId
                      ? 'Cập Nhật (Enter)'
                      : 'Lưu Bản Mỏng (Enter)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LIGHTBOX MODAL WITH 3-WAVELENGTH SWITCHER */}
      {lightboxData && (
        <div
          onClick={() => setLightboxData(null)}
          className="fixed inset-0 bg-slate-950/95 backdrop-blur-md z-[100] modal-safe-top pb-safe flex flex-col items-center justify-between px-3 sm:px-5 animate-in fade-in"
        >
          {/* Lightbox Header Bar (Safely below iPhone Battery / Dynamic Island) */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl flex items-center justify-between gap-2 text-white pb-3 border-b border-slate-800"
          >
            <div className="min-w-0">
              <h4 className="font-bold text-sm sm:text-base flex items-center gap-2 truncate">
                <span className="truncate">Bản mỏng {lightboxData.title}</span>
                <span className="text-xs text-slate-400 font-mono truncate hidden sm:inline">({lightboxData.eluent})</span>
              </h4>
              {lightboxData.timestampLabel && (
                <p className="text-[11px] text-slate-400 font-mono flex items-center gap-1 mt-0.5">
                  <Calendar className="w-3 h-3 text-indigo-400" />
                  <span>Chụp lúc: {lightboxData.timestampLabel}</span>
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => {
                  const plate = tlcList.find((p) => p.id === lightboxData.plateId);
                  if (plate) handleDownloadPlateImages(plate);
                }}
                className="bg-slate-800 hover:bg-indigo-600 text-white px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer min-h-[42px]"
                title="Tải tất cả ảnh sắc ký của bản mỏng này"
              >
                <Download className="w-4 h-4" />
                <span>Tải ảnh</span>
              </button>

              <button
                type="button"
                onClick={() => setLightboxData(null)}
                className="bg-rose-600 hover:bg-rose-500 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-lg min-h-[42px]"
                title="Đóng (Esc)"
              >
                <span>Đóng</span>
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Lightbox Image Container */}
          <div className="relative flex-1 w-full max-w-4xl flex items-center justify-center p-2 overflow-hidden">
            {lightboxData.images[lightboxData.activeType] ? (
              <img
                onClick={(e) => e.stopPropagation()}
                src={lightboxData.images[lightboxData.activeType]}
                alt={`Zoom ${lightboxData.activeType}`}
                className="max-w-full max-h-[70vh] object-contain rounded-2xl shadow-2xl"
              />
            ) : (
              <div
                onClick={(e) => e.stopPropagation()}
                className="text-center text-slate-500"
              >
                <FileImage className="w-16 h-16 mx-auto mb-2 opacity-30" />
                <p className="text-sm">Chưa có ảnh ở chế độ {lightboxData.activeType}</p>
              </div>
            )}
          </div>

          {/* Lightbox 3-Wavelength Switcher + Thumb-Zone Close Button (Bottom Bar) */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-slate-900/95 border border-slate-800 p-2 rounded-2xl backdrop-blur-sm flex items-center gap-1.5 mb-2"
          >
            <button
              type="button"
              onClick={() => setLightboxData({ ...lightboxData, activeType: 'uv254' })}
              className={`flex-1 py-2.5 px-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] ${
                lightboxData.activeType === 'uv254'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Sun className="w-3.5 h-3.5 flex-shrink-0" />
              <span>UV 254</span>
            </button>

            <button
              type="button"
              onClick={() => setLightboxData({ ...lightboxData, activeType: 'uv365' })}
              className={`flex-1 py-2.5 px-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] ${
                lightboxData.activeType === 'uv365'
                  ? 'bg-violet-600 text-white shadow-xs'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Moon className="w-3.5 h-3.5 flex-shrink-0" />
              <span>UV 365</span>
            </button>

            <button
              type="button"
              onClick={() => setLightboxData({ ...lightboxData, activeType: 'reagent' })}
              className={`flex-1 py-2.5 px-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 truncate min-h-[42px] ${
                lightboxData.activeType === 'reagent'
                  ? 'bg-amber-500 text-amber-950 shadow-xs'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Droplet className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">{lightboxData.stainName || 'Thuốc thử'}</span>
            </button>

            <button
              type="button"
              onClick={() => setLightboxData(null)}
              className="py-2.5 px-3 rounded-xl text-xs font-bold bg-rose-600/90 hover:bg-rose-600 text-white flex items-center justify-center gap-1 min-h-[42px] flex-shrink-0 sm:hidden"
              title="Đóng ảnh"
            >
              <X className="w-4 h-4" />
              <span>Đóng</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
