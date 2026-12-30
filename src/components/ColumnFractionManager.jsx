import { prepareTlcDownloadImages } from '../services/firebase';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { cycleFraction, deleteAccidentalFraction, resizeFractions } from '../domain/fractions.js';
import { DecimalInput } from './DecimalInput.jsx';
import { formatDecimal } from '../domain/display.js';
import React, { useState, useRef, useEffect } from 'react';
import {
  Grid,
  Filter,
  Layers,
  Camera,
  Upload,
  Plus,
  Minus,
  Trash2,
  Scale,
  Award,
  Sparkles,
  ChevronRight,
  CheckCircle,
  CheckCircle2,
  HelpCircle,
  Info,
  Maximize2,
  X,
  Pencil,
  Sun,
  Moon,
  Droplet,
  Tag,
  FlaskConical,
  Eye,
  Clock,
  Calendar,
  ArrowRight,
  Download,
  QrCode
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { parseDecimal } from './StoichiometryTable';
import { theoreticalMass, validateHplcAreaValue } from '../domain/chemistry.js';
import { downloadTlcZip } from '../services/downloads.js';
import {
  sortFractionTlcNewestFirst,
  sortFractionGroupsNewestFirst
} from '../domain/tlcSort.js';
import { usePersistedCollapse } from '../hooks/usePersistedCollapse';
import { CollapseToggleButton } from './CollapseToggleButton';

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
  'Hexan : EtOAc (9 : 1)',
  'Hexan : EtOAc (4 : 1)',
  'Hexan : EtOAc (3 : 1)',
  'Hexan : EtOAc (2 : 1)',
  'Hexan : EtOAc (1 : 1)',
  'DCM : MeOH (95 : 5)',
  'DCM : MeOH (9 : 1)',
  'Petroleum Ether : Acetone (5 : 1)'
];

export const FRACTION_COLOR_PALETTE = [
  { name: 'Xanh lục bảo', hex: '#10b981' },
  { name: 'Xanh ngọc', hex: '#06b6d4' },
  { name: 'Xanh dương', hex: '#3b82f6' },
  { name: 'Tím violet', hex: '#8b5cf6' },
  { name: 'Cam hổ phách', hex: '#f59e0b' },
  { name: 'Cam đậm', hex: '#f97316' },
  { name: 'Hồng sen', hex: '#ec4899' },
  { name: 'Đỏ san hô', hex: '#ef4444' }
];

export const ColumnFractionManager = ({
  onFractionTouched,
  experimentId,
  experimentCode = '',
  experimentTitle = '',
  columnData,
  onChange,
  onQuickCreateSample,
  limitingMoles = 0,
  targetMW = 0,
  rawTargetMW = '',
  onTargetMWChange,
  crudeMass = 0,
  massUnit = 'g',
  moleUnit = 'mol',
  limitingCoefficient = 1,
  productCoefficient = 1
}) => {
  const { uploadImage } = useExperiment();
  const [isMainOpen, , toggleMainOpen] = usePersistedCollapse(experimentId, 'column', true);
  const [isParamsOpen, , toggleParamsOpen] = usePersistedCollapse(experimentId, 'column.params', true);
  const [isRackOpen, , toggleRackOpen] = usePersistedCollapse(experimentId, 'column.rack', true);
  const [isFracTlcOpen, , toggleFracTlcOpen] = usePersistedCollapse(experimentId, 'column.fractionTlc', true);
  const [isPoolingOpen, , togglePoolingOpen] = usePersistedCollapse(experimentId, 'column.pooling', true);
  const [isEppendorfOpen, , toggleEppendorfOpen] = usePersistedCollapse(experimentId, 'column.eppendorf', true);

  const {
    columnParams = {
      silicaMass: '30',
      columnSize: '2.0 cm x 30 cm',
      eluentMode: 'gradient',
      isocraticSystem: 'Hexan : EtOAc',
      isocraticRatio: '4 : 1',
      gradientStart: 'Hexan : EtOAc (9 : 1)',
      gradientEnd: 'Hexan : EtOAc (4 : 1)',
      eluentGradient: 'Hexan : EtOAc (9 : 1) -> (4 : 1)'
    },
    totalFractions = 10,
    fractions = Array.from({ length: 10 }, (_, i) => ({
      number: i + 1,
      tlcChecked: false,
      spotPattern: 'empty',
      group: null,
      note: ''
    })),
    fractionGroups = [],
    fractionTlcPlates = [],
    eppendorfYield = {
      tubes: [
        { id: 'tube-1', label: 'Ống 1', tag: 'spc', tareMass: '', grossMass: '', productMass: 0 }
      ],
      tubeTareMass: '',
      tubeGrossMass: '',
      productMass: 0,
      byproductMass: 0,
      targetMW: '',
      theoreticalYield: 0,
      yieldPercent: 0,
      purityHplc: '',
      hplcConfirmed: false,
      meltingPoint: '',
      productAppearance: '',
      fractionTlcImages: []
    }
  } = columnData || {};

  // Local state for grouping builder
  const [groupName, setGroupName] = useState('');
  const [groupTag, setGroupTag] = useState('spc'); // 'spc' (sản phẩm chính) | 'spp' (sản phẩm phụ)
  const [fromFraction, setFromFraction] = useState(1);
  const [toFraction, setToFraction] = useState(1);
  const [groupColor, setGroupColor] = useState('#10b981');

  // Fraction TLC Modal State
  const [fracTlcModalOpen, setFracTlcModalOpen] = useState(false);
  const [editingFracTlcId, setEditingFracTlcId] = useState(null);
  const [fracPlateName, setFracPlateName] = useState('');
  const [fracBatchToast, setFracBatchToast] = useState(null);
  const [fracSpottedInput, setFracSpottedInput] = useState('');
  const [fracCaptureDatetime, setFracCaptureDatetime] = useState(() => toLocalDatetimeInput(new Date().toISOString()));
  const [fracOriginalTimestamp, setFracOriginalTimestamp] = useState(null);
  const [fracTimestampModified, setFracTimestampModified] = useState(false);
  const [fracEluent, setFracEluent] = useState('Hexan : EtOAc (4 : 1)');
  const [fracStain, setFracStain] = useState('Vanillin / H2SO4');
  const [customFracStain, setCustomFracStain] = useState('');
  const [fracNotes, setFracNotes] = useState('');
  const [fracSlot, setFracSlot] = useState('uv254'); // 'uv254' | 'uv365' | 'reagent'
  const [fracPhoto254, setFracPhoto254] = useState({ preview: null, file: null });
  const [fracPhoto365, setFracPhoto365] = useState({ preview: null, file: null });
  const [fracPhotoReagent, setFracPhotoReagent] = useState({ preview: null, file: null });
  const [fracPhotoLoadingSlot, setFracPhotoLoadingSlot] = useState(null);
  const [fracUploading, setFracUploading] = useState(false);
  const [fracModalSessionKey, setFracModalSessionKey] = useState(0);
  const fracModalSessionRef = useRef(0);
  const fracSavingRef = useRef(false);
  const [activeTabPerFracTlc, setActiveTabPerFracTlc] = useState({});

  // Pooled Sample TLC Modal State
  const [poolTlcModalOpen, setPoolTlcModalOpen] = useState(false);
  const [activeGroupId, setActiveGroupId] = useState(null);
  const [poolCaptureDatetime, setPoolCaptureDatetime] = useState(() => toLocalDatetimeInput(new Date().toISOString()));
  const [poolOriginalTimestamp, setPoolOriginalTimestamp] = useState(null);
  const [poolTimestampModified, setPoolTimestampModified] = useState(false);
  const [poolTlcSlot, setPoolTlcSlot] = useState('uv254');
  const [poolPhoto254, setPoolPhoto254] = useState({ preview: null, file: null });
  const [poolPhoto365, setPoolPhoto365] = useState({ preview: null, file: null });
  const [poolPhotoReagent, setPoolPhotoReagent] = useState({ preview: null, file: null });
  const [poolPhotoLoadingSlot, setPoolPhotoLoadingSlot] = useState(null);
  const [poolEluent, setPoolEluent] = useState('Hexan : EtOAc (3 : 1)');
  const [poolStain, setPoolStain] = useState('Vanillin / H2SO4');
  const [customPoolStain, setCustomPoolStain] = useState('');
  const [poolPurity, setPoolPurity] = useState('pure'); // 'pure' | 'trace_impurity' | 'mixed'
  const [poolNotes, setPoolNotes] = useState('');
  const [poolUploading, setPoolUploading] = useState(false);
  const [poolModalSessionKey, setPoolModalSessionKey] = useState(0);
  const poolModalSessionRef = useRef(0);
  const poolSavingRef = useRef(false);
  const [activeTabPerPoolGroup, setActiveTabPerPoolGroup] = useState({});

  // Lightbox Modal State
  const [lightboxData, setLightboxData] = useState(null);

  // Resize fraction grid if user changes total count N
  const handleFractionCountChange = (newCount) => {
    const count = Math.max(1, Math.min(200, parseInt(newCount, 10) || 1));
    try { onChange(resizeFractions(columnData, count)); } catch (error) { alert(error.message); }
  };

  // Add single next fraction tube (F_N+1)
  const handleAddNextTube = () => {
    const currentList = fractions && fractions.length > 0 ? fractions : [];
    const nextNumber = Math.max(0, ...currentList.map((f) => f.number)) + 1;
    if (nextNumber > 200) { alert('Giới hạn 200 phân đoạn.'); return; }
    const newTube = {
      number: nextNumber,
      tlcChecked: false,
      spotPattern: 'empty',
      group: null,
      note: ''
    };
    const updated = [...currentList, newTube];
    onChange({
      ...columnData,
      totalFractions: updated.length,
      fractions: updated
    });
  };

  // Remove last fraction tube (minimum 1 tube) and keep groups synced
  const handleRemoveLastTube = () => {
    const last = fractions.at(-1);
    if (last) handleDeleteSpecificTube(last.number);

  };

  // Toggle fraction status when user clicks an individual tube
  const toggleFractionState = (fractionNumber) => {
    onChange(cycleFraction(columnData, fractionNumber));
  };

  // Quick toggle tube in spottedFractions string for Fraction TLC
  const toggleSpottedTube = (tubeNum) => {
    const label = `F${tubeNum}`;
    const numStr = String(tubeNum);
    const currentParts = fracSpottedInput
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    let nextParts;
    if (currentParts.some((p) => p.toUpperCase() === label.toUpperCase() || p === numStr)) {
      nextParts = currentParts.filter((p) => p.toUpperCase() !== label.toUpperCase() && p !== numStr);
    } else {
      nextParts = [...currentParts, label];
    }
    setFracSpottedInput(nextParts.join(', '));
  };

  // Add pooled fraction group (e.g. F8 -> F15)
  const handleAddGroup = () => {
    const from = Number(fromFraction), to = Number(toFraction);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < 1 || from > totalFractions || to > totalFractions) { alert('Khoảng gộp phải nằm trong các ống hiện có.'); return; }
    const start = Math.min(from, to);
    const end = Math.max(from, to);
    const numbers = [];
    for (let i = start; i <= end; i++) numbers.push(i);

    if (numbers.some((n) => fractions.find((f) => f.number === n)?.discarded || !fractions.some((f) => f.number === n))) { alert('Khoảng gộp có ống bỏ/không tồn tại.'); return; }
    const overlap = numbers.filter((n) => fractions.some((f) => f.number === n && f.group) || fractionGroups.some((g) => g.fractionNumbers?.includes(n)));
    if (overlap.length) { alert(`Ống đã thuộc nhóm khác: ${overlap.map((n) => `F${n}`).join(', ')}`); return; }
    const tag = groupTag || 'spc';
    const color = groupColor || (tag === 'spc' ? '#10b981' : '#f59e0b');
    const defaultName = tag === 'spc' ? `Sản phẩm chính F${start}-F${end}` : `Sản phẩm phụ F${start}-F${end}`;

    const newGroupId = `group-${Date.now()}`;
    const newGroup = {
      id: newGroupId,
      name: groupName.trim() || defaultName,
      tag: tag, // 'spc' | 'spp'
      range: `F${start} - F${end}`,
      fractionNumbers: numbers,
      color: color,
      tlc: null
    };

    // Mark fractions as belonging to group
    const updatedFractions = fractions.map((f) => {
      if (numbers.includes(f.number)) {
        return {
          ...f,
          group: newGroupId,
          groupTag: tag,
          groupColor: color,
          spotPattern: tag === 'spc' ? 'product' : 'impurity',
          tlcChecked: true
        };
      }
      return f;
    });

    onChange({
      ...columnData,
      fractions: updatedFractions,
      fractionGroups: [...fractionGroups, newGroup]
    });

    setGroupName('');
  };

  // Add pooled fraction group and open TLC modal immediately
  const handleAddGroupAndOpenTlc = () => {
    const start = Math.min(fromFraction, toFraction);
    const end = Math.max(fromFraction, toFraction);
    const numbers = [];
    for (let i = start; i <= end; i++) numbers.push(i);

    const tag = groupTag || 'spc';
    const color = groupColor || (tag === 'spc' ? '#10b981' : '#f59e0b');
    const defaultName = tag === 'spc' ? `Sản phẩm chính F${start}-F${end}` : `Sản phẩm phụ F${start}-F${end}`;

    const newGroupId = `group-${Date.now()}`;
    const newGroup = {
      id: newGroupId,
      name: groupName.trim() || defaultName,
      tag: tag,
      range: `F${start} - F${end}`,
      fractionNumbers: numbers,
      color: color,
      tlc: null
    };

    const updatedFractions = fractions.map((f) => {
      if (numbers.includes(f.number)) {
        return {
          ...f,
          group: newGroupId,
          groupTag: tag,
          groupColor: color,
          spotPattern: tag === 'spc' ? 'product' : 'impurity',
          tlcChecked: true
        };
      }
      return f;
    });

    const updatedGroups = [...(fractionGroups || []), newGroup];

    onChange({
      ...columnData,
      fractions: updatedFractions,
      fractionGroups: updatedGroups
    });

    setGroupName('');
    handleOpenPoolTlc(newGroup);
  };

  // Remove a group
  const handleRemoveGroup = (groupId) => {
    const updatedGroups = fractionGroups.filter((g) => String(g.id) !== String(groupId));
    const updatedFractions = fractions.map((f) => {
      if (String(f.group) === String(groupId)) {
        return {
          ...f,
          group: null,
          groupTag: null,
          groupColor: null,
          spotPattern: 'empty'
        };
      }
      return f;
    });

    onChange({
      ...columnData,
      fractionGroups: updatedGroups,
      fractions: updatedFractions
    });
  };

  // Rename a pooled group
  const handleUpdateGroupName = (groupId, newName) => {
    const updatedGroups = fractionGroups.map((g) =>
      String(g.id) === String(groupId) ? { ...g, name: newName } : g
    );
    onChange({
      ...columnData,
      fractionGroups: updatedGroups
    });
  };

  // Change tag of an existing group
  const handleUpdateGroupTag = (groupId, newTag) => {
    const defaultColor = newTag === 'spc' ? '#10b981' : '#f59e0b';
    const updatedGroups = fractionGroups.map((g) =>
      String(g.id) === String(groupId) ? { ...g, tag: newTag, color: g.color || defaultColor } : g
    );
    const updatedFractions = fractions.map((f) => {
      if (String(f.group) === String(groupId)) {
        return {
          ...f,
          groupTag: newTag,
          spotPattern: newTag === 'spc' ? 'product' : 'impurity'
        };
      }
      return f;
    });

    onChange({
      ...columnData,
      fractionGroups: updatedGroups,
      fractions: updatedFractions
    });
  };

  // Change color of an existing group
  const handleUpdateGroupColor = (groupId, newColor) => {
    const updatedGroups = fractionGroups.map((g) =>
      String(g.id) === String(groupId) ? { ...g, color: newColor } : g
    );
    const updatedFractions = fractions.map((f) => {
      if (String(f.group) === String(groupId)) {
        return {
          ...f,
          groupColor: newColor
        };
      }
      return f;
    });

    onChange({
      ...columnData,
      fractionGroups: updatedGroups,
      fractions: updatedFractions
    });
  };

  // Eluent Mode: 'isocratic' (cố định 1 hệ) | 'gradient' (từ hệ này sang hệ kia)
  const currentEluentMode = columnParams.eluentMode || (
    columnParams.eluentGradient && columnParams.eluentGradient.includes('->')
      ? 'gradient'
      : 'isocratic'
  );

  const currentIsocraticSystem = columnParams.isocraticSystem ?? (
    currentEluentMode === 'isocratic' && columnParams.eluentGradient
      ? (columnParams.eluentGradient.includes('(') ? columnParams.eluentGradient.split('(')[0].trim() : columnParams.eluentGradient.trim())
      : 'Hexan : EtOAc'
  );

  const currentIsocraticRatio = columnParams.isocraticRatio ?? (
    currentEluentMode === 'isocratic' && columnParams.eluentGradient
      ? (columnParams.eluentGradient.match(/\((.*?)\)/)?.[1]?.trim() || '4 : 1')
      : '4 : 1'
  );

  const currentGradientStart = columnParams.gradientStart ?? (
    columnParams.eluentGradient && columnParams.eluentGradient.includes('->')
      ? columnParams.eluentGradient.split('->')[0].trim()
      : 'Hexan : EtOAc (9 : 1)'
  );

  const currentGradientEnd = columnParams.gradientEnd ?? (
    columnParams.eluentGradient && columnParams.eluentGradient.includes('->')
      ? columnParams.eluentGradient.split('->')[1].trim()
      : 'Hexan : EtOAc (4 : 1)'
  );

  const handleUpdateEluentMode = (mode) => {
    const isIso = mode === 'isocratic';
    const computedGradientStr = isIso
      ? `${currentIsocraticSystem} (${currentIsocraticRatio})`
      : `${currentGradientStart} -> ${currentGradientEnd}`;

    onChange({
      ...columnData,
      columnParams: {
        ...columnParams,
        eluentMode: mode,
        isocraticSystem: currentIsocraticSystem,
        isocraticRatio: currentIsocraticRatio,
        gradientStart: currentGradientStart,
        gradientEnd: currentGradientEnd,
        eluentGradient: computedGradientStr
      }
    });
  };

  const handleUpdateIsocratic = (system, ratio) => {
    const sys = system.trim();
    const rat = ratio.trim();
    const computedStr = rat ? `${sys} (${rat})` : sys;

    onChange({
      ...columnData,
      columnParams: {
        ...columnParams,
        eluentMode: 'isocratic',
        isocraticSystem: system,
        isocraticRatio: ratio,
        eluentGradient: computedStr
      }
    });
  };

  const handleUpdateGradient = (start, end) => {
    const computedStr = `${start.trim()} -> ${end.trim()}`;
    onChange({
      ...columnData,
      columnParams: {
        ...columnParams,
        eluentMode: 'gradient',
        gradientStart: start,
        gradientEnd: end,
        eluentGradient: computedStr
      }
    });
  };

  const handleApplyEluentPreset = (preset) => {
    if (currentEluentMode === 'isocratic') {
      handleUpdateIsocratic(preset.system, preset.ratio);
    } else {
      handleUpdateGradient(preset.label, currentGradientEnd);
    }
  };

  // Tubes normalization (backward-compatible, default tag = 'spc')
  const tubes = (Array.isArray(eppendorfYield?.tubes) && eppendorfYield.tubes.length > 0)
    ? eppendorfYield.tubes
    : [
        {
          id: 'tube-1',
          label: 'Ống 1',
          tag: 'spc',
          tareMass: eppendorfYield?.tubeTareMass || '0',
          grossMass: eppendorfYield?.tubeGrossMass || '0',
          productMass: eppendorfYield?.productMass || 0
        }
      ];

  const recalculateYield = (updatedTubes, currentYieldObj = eppendorfYield, customMW = null) => {
    const spcTubes = updatedTubes.filter((t) => (t.tag || 'spc') === 'spc');
    const sppTubes = updatedTubes.filter((t) => t.tag === 'spp');
    const totalProdMass = spcTubes.reduce((sum, t) => sum + (t.productMass || 0), 0);
    const totalByproductMass = sppTubes.reduce((sum, t) => sum + (t.productMass || 0), 0);
    const roundedProd = totalProdMass;
    const roundedByprod = totalByproductMass;

    const mw =
      customMW !== null
        ? customMW
        : targetMW > 0
        ? targetMW
        : parseDecimal(currentYieldObj?.targetMW);

    let scale = 1;
    if (moleUnit === 'mmol' && massUnit === 'g') scale = 0.001;
    if (moleUnit === 'mol' && massUnit === 'mg') scale = 1000;

    let theoYield = 0;
    let yieldPct = 0;
    if (limitingMoles > 0 && mw > 0) {
      theoYield = theoreticalMass(limitingMoles, mw, { mass: massUnit, mole: moleUnit }, limitingCoefficient, productCoefficient);
      if (theoYield > 0 && roundedProd > 0) {
        yieldPct = (roundedProd / theoYield) * 100;
      }
    }

    const firstTare = updatedTubes[0]?.tareMass || '0';
    const firstGross = updatedTubes[0]?.grossMass || '0';

    onChange({
      ...columnData,
      eppendorfYield: {
        ...currentYieldObj,
        tubes: updatedTubes,
        tubeTareMass: firstTare,
        tubeGrossMass: firstGross,
        productMass: roundedProd,
        byproductMass: roundedByprod,
        theoreticalYield: theoYield,
        yieldPercent: yieldPct
      }
    });
  };

  const handleTubeChange = (tubeId, field, val) => {
    const cleanVal = typeof val === 'string' ? val.replace(/[^0-9.,]/g, '') : val;
    const updatedTubes = tubes.map((t) => {
      if (t.id !== tubeId) return t;
      const nextTube = { ...t, [field]: cleanVal };
      const tare = parseDecimal(field === 'tareMass' ? cleanVal : t.tareMass);
      const gross = parseDecimal(field === 'grossMass' ? cleanVal : t.grossMass);
      nextTube.productMass = Math.max(0, gross - tare);
      return nextTube;
    });

    recalculateYield(updatedTubes, eppendorfYield);
  };

  const handleTubeTagChange = (tubeId, newTag) => {
    const updatedTubes = tubes.map((t) => (t.id === tubeId ? { ...t, tag: newTag } : t));
    recalculateYield(updatedTubes, eppendorfYield);
  };

  const handleTubeLabelChange = (tubeId, newLabel) => {
    const updatedTubes = tubes.map((t) => (t.id === tubeId ? { ...t, label: newLabel } : t));
    onChange({
      ...columnData,
      eppendorfYield: {
        ...eppendorfYield,
        tubes: updatedTubes
      }
    });
  };

  const handleAddTube = () => {
    const nextNum = tubes.length + 1;
    const newTube = {
      id: `tube-${Date.now()}`,
      label: `Ống ${nextNum}`,
      tag: 'spc',
      tareMass: '0',
      grossMass: '0',
      productMass: 0
    };
    const updatedTubes = [...tubes, newTube];
    recalculateYield(updatedTubes, eppendorfYield);
  };

  const handleRemoveTube = (tubeId) => {
    if (tubes.length <= 1) return;
    const updatedTubes = tubes.filter((t) => t.id !== tubeId);
    recalculateYield(updatedTubes, eppendorfYield);
  };

  const handleEppendorfParamChange = (field, val) => {
    onChange({
      ...columnData,
      eppendorfYield: {
        ...eppendorfYield,
        [field]: val
      }
    });
  };

  // X removes an unused tube added by mistake; physical disposal is a state.
  const handleDeleteSpecificTube = (tubeNumber) => {
    try { onChange(deleteAccidentalFraction(columnData, tubeNumber)); }
    catch (error) { alert(error.message); }

  };

  // Derived yields are recalculated centrally; mounting this component does not write data.


  // Helper to close & reset Fraction TLC modal cleanly
  const handleCloseFracTlcModal = () => {
    fracModalSessionRef.current += 1;
    setFracTlcModalOpen(false);
    setEditingFracTlcId(null);
    setFracUploading(false);
    setFracPhotoLoadingSlot(null);
    fracSavingRef.current = false;
    setFracPhoto254({ preview: null, file: null });
    setFracPhoto365({ preview: null, file: null });
    setFracPhotoReagent({ preview: null, file: null });
  };

  // Helper to close & reset Pooled Sample TLC modal cleanly
  const handleClosePoolTlcModal = () => {
    poolModalSessionRef.current += 1;
    setPoolTlcModalOpen(false);
    setActiveGroupId(null);
    setPoolUploading(false);
    setPoolPhotoLoadingSlot(null);
    poolSavingRef.current = false;
    setPoolPhoto254({ preview: null, file: null });
    setPoolPhoto365({ preview: null, file: null });
    setPoolPhotoReagent({ preview: null, file: null });
  };

  // Helper to handle local photo selection via native label input (compresses immediately on iOS/Android/Mac)
  // Guarded by modalSessionRef so stale uploads never leak into another modal session or slot
  const handlePhotoSelect = async (e, mode, slotKey) => {
    const inputEl = e.target;
    const files = Array.from(inputEl.files || []);
    if (files.length === 0) return;
    inputEl.value = '';

    const isFrac = mode === 'frac';
    const sessionToken = isFrac ? fracModalSessionRef.current : poolModalSessionRef.current;
    const setLoading = isFrac ? setFracPhotoLoadingSlot : setPoolPhotoLoadingSlot;

    const setPhotoForSlot = (sKey, val) => {
      if (isFrac) {
        if (sKey === 'uv254') setFracPhoto254(val);
        else if (sKey === 'uv365') setFracPhoto365(val);
        else if (sKey === 'reagent') setFracPhotoReagent(val);
      } else {
        if (sKey === 'uv254') setPoolPhoto254(val);
        else if (sKey === 'uv365') setPoolPhoto365(val);
        else if (sKey === 'reagent') setPoolPhotoReagent(val);
      }
    };

    // SINGLE FILE UPLOAD
    if (files.length === 1) {
      const file = files[0];
      setLoading(slotKey);

      try {
        const uploadFolder = isFrac ? `fraction_tlc_${slotKey}` : `pool_tlc_${slotKey}`;
        const processedUrl = await uploadImage(file, uploadFolder);
        const currentToken = isFrac ? fracModalSessionRef.current : poolModalSessionRef.current;
        if (currentToken !== sessionToken) return;
        if (processedUrl) {
          setPhotoForSlot(slotKey, { preview: processedUrl, file: null });
        }
      } catch (err) {
        const currentToken = isFrac ? fracModalSessionRef.current : poolModalSessionRef.current;
        if (currentToken !== sessionToken) return;
        const reader = new FileReader();
        reader.onload = () => {
          const latestToken = isFrac ? fracModalSessionRef.current : poolModalSessionRef.current;
          if (latestToken !== sessionToken) return;
          setPhotoForSlot(slotKey, { preview: reader.result, file });
          setLoading((prev) => (prev === slotKey ? null : prev));
        };
        reader.readAsDataURL(file);
        return;
      } finally {
        const currentToken = isFrac ? fracModalSessionRef.current : poolModalSessionRef.current;
        if (currentToken === sessionToken) {
          setLoading((prev) => (prev === slotKey ? null : prev));
        }
      }
      return;
    }

    // MULTIPLE FILES UPLOAD (e.g. user selected 2-3 photos at once from gallery)
    const allSlots = ['uv254', 'uv365', 'reagent'];
    const startIdx = allSlots.indexOf(slotKey);
    const targetSlots = startIdx >= 0 ? allSlots.slice(startIdx).concat(allSlots.slice(0, startIdx)) : allSlots;

    setLoading(slotKey);
    try {
      for (let i = 0; i < files.length && i < allSlots.length; i++) {
        const file = files[i];
        const sKey = targetSlots[i] || allSlots[i];
        const uploadFolder = isFrac ? `fraction_tlc_${sKey}` : `pool_tlc_${sKey}`;
        try {
          const processedUrl = await uploadImage(file, uploadFolder);
          const currentToken = isFrac ? fracModalSessionRef.current : poolModalSessionRef.current;
          if (currentToken !== sessionToken) return;
          if (processedUrl) {
            setPhotoForSlot(sKey, { preview: processedUrl, file: null });
          }
        } catch {
          const reader = new FileReader();
          reader.onload = () => {
            const latestToken = isFrac ? fracModalSessionRef.current : poolModalSessionRef.current;
            if (latestToken !== sessionToken) return;
            setPhotoForSlot(sKey, { preview: reader.result, file });
          };
          reader.readAsDataURL(file);
        }
      }
    } finally {
      const currentToken = isFrac ? fracModalSessionRef.current : poolModalSessionRef.current;
      if (currentToken === sessionToken) {
        setLoading(null);
      }
    }
  };

  // Lock body scroll when any modal/lightbox is open so iOS virtual keyboard does not drift caret coordinates
  useEffect(() => {
    if (!fracTlcModalOpen && !poolTlcModalOpen && !lightboxData) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow || '';
    };
  }, [fracTlcModalOpen, poolTlcModalOpen, lightboxData]);

  // Synchronous converter: Base64 DataURL -> File/Blob (preserves transient user activation for multi-file download)
  const dataUrlToFileSync = (dataUrl, fileName) => {
    const arr = dataUrl.split(',');
    const mimeMatch = arr[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    const blob = new Blob([u8arr], { type: mime });
    const file = new File([blob], fileName, { type: mime });
    return { blob, file };
  };

  // Download all uploaded TLC photos helper (supports simultaneous 3-image download on iOS, iPadOS, Mac, and PC)
  const handleDownloadTlcImages = async (images, prefix = 'TLC', stainName = 'ThuocThu') => {
    try { await downloadTlcZip(images, prefix, { stainName }, prepareTlcDownloadImages); }
    catch (error) { alert(error.message); }
  };

  const handleOpenAddFracTlc = () => {
    fracModalSessionRef.current += 1;
    setFracModalSessionKey(fracModalSessionRef.current);
    fracSavingRef.current = false;
    setFracUploading(false);
    setFracPhotoLoadingSlot(null);
    setEditingFracTlcId(null);
    const existingCount = (Array.isArray(fractionTlcPlates) ? fractionTlcPlates : Object.values(fractionTlcPlates || {})).length;
    setFracPlateName(`Bản #${existingCount + 1}`);
    setFracBatchToast(null);
    const nowIso = new Date().toISOString();
    setFracOriginalTimestamp(nowIso);
    setFracCaptureDatetime(toLocalDatetimeInput(nowIso));
    setFracTimestampModified(false);
    setFracSpottedInput('');
    setFracEluent(columnParams.eluentGradient || 'Hexan : EtOAc (4 : 1)');
    setFracStain('Vanillin / H2SO4');
    setCustomFracStain('');
    setFracNotes('');
    setFracSlot('uv254');
    setFracPhoto254({ preview: null, file: null });
    setFracPhoto365({ preview: null, file: null });
    setFracPhotoReagent({ preview: null, file: null });
    setFracTlcModalOpen(true);
  };

  // Open Edit Fraction TLC Modal
  const handleOpenEditFracTlc = (plate) => {
    fracModalSessionRef.current += 1;
    setFracModalSessionKey(fracModalSessionRef.current);
    fracSavingRef.current = false;
    setFracUploading(false);
    setFracPhotoLoadingSlot(null);
    const resolvedId = plate.id || `frac-tlc-${Date.now()}`;
    setEditingFracTlcId(resolvedId);
    setFracBatchToast(null);
    setFracPlateName(plate.name || `Bản sắc ký`);
    const existingIso = plate.timestamp || null;

    setFracOriginalTimestamp(existingIso);
    setFracCaptureDatetime(toLocalDatetimeInput(existingIso));
    setFracTimestampModified(false);
    setFracSpottedInput(plate.spottedFractions || '');
    setFracEluent(plate.eluent || 'Hexan : EtOAc (4 : 1)');
    const isStandard = COMMON_STAINS.includes(plate.stainName);
    if (isStandard) {
      setFracStain(plate.stainName);
      setCustomFracStain('');
    } else {
      setFracStain('Khác (Tự nhập)');
      setCustomFracStain(plate.stainName || '');
    }
    setFracNotes(plate.notes || '');
    const img254 = plate.images?.uv254 || null;
    const img365 = plate.images?.uv365 || null;
    const imgReagent = plate.images?.reagent || null;
    setFracSlot(img254 ? 'uv254' : img365 ? 'uv365' : imgReagent ? 'reagent' : 'uv254');
    setFracPhoto254({ preview: img254, file: null });
    setFracPhoto365({ preview: img365, file: null });
    setFracPhotoReagent({ preview: imgReagent, file: null });
    setFracTlcModalOpen(true);
  };

  // Save Fraction TLC Plate (supports keepOpenForNext = true for continuous shooting of multiple plates)
  const handleSaveFracTlc = async (keepOpenForNext = false) => {
    if (fracSavingRef.current || fracUploading || fracPhotoLoadingSlot) return;
    fracSavingRef.current = true;
    setFracUploading(true);
    const saveSession = fracModalSessionRef.current;

    const targetFracPlateId = editingFracTlcId;

    try {
      let url254 = fracPhoto254.preview || '';
      if (fracPhoto254.file) {
        try {
          url254 = await uploadImage(fracPhoto254.file, 'fraction_tlc_254');
        } catch (err) {
          throw err;
        }
      }

      let url365 = fracPhoto365.preview || '';
      if (fracPhoto365.file) {
        try {
          url365 = await uploadImage(fracPhoto365.file, 'fraction_tlc_365');
        } catch (err) {
          throw err;
        }
      }

      let urlReagent = fracPhotoReagent.preview || '';
      if (fracPhotoReagent.file) {
        try {
          urlReagent = await uploadImage(fracPhotoReagent.file, 'fraction_tlc_reagent');
        } catch (err) {
          throw err;
        }
      }

      const finalStain =
        fracStain === 'Khác (Tự nhập)'
          ? customFracStain.trim() || 'Thuốc thử hiện màu'
          : fracStain;

      if (fracModalSessionRef.current !== saveSession) return;
      const resolvedTimestamp = fracTimestampModified
        ? fromLocalDatetimeInput(fracCaptureDatetime, fracOriginalTimestamp)
        : (targetFracPlateId ? fracOriginalTimestamp : (fracOriginalTimestamp || new Date().toISOString()));

      const currentPlates = Array.isArray(fractionTlcPlates)
        ? fractionTlcPlates
        : (fractionTlcPlates && typeof fractionTlcPlates === 'object' ? Object.values(fractionTlcPlates) : []);

      const fallbackName = targetFracPlateId
        ? (currentPlates.find((p, idx) => (p.id || `frac-tlc-${idx + 1}`) === targetFracPlateId)?.name || 'Bản sắc ký')
        : `Bản #${currentPlates.length + 1}`;

      const payload = {
        name: fracPlateName.trim() || fallbackName,
        spottedFractions: fracSpottedInput.trim() || 'Chưa ghi số phân đoạn',
        eluent: fracEluent,
        stainName: finalStain,
        notes: fracNotes,
        images: {
          uv254: url254 || null,
          uv365: url365 || null,
          reagent: urlReagent || null
        },
        timestamp: resolvedTimestamp
      };

      let updatedPlates;
      if (targetFracPlateId) {
        updatedPlates = currentPlates.map((p, idx) => {
          const pId = p.id || `frac-tlc-${idx + 1}`;
          return pId === targetFracPlateId
            ? {
                ...p,
                id: pId,
                ...payload,
                timestamp: fracTimestampModified ? resolvedTimestamp : (p.timestamp || resolvedTimestamp)
              }
            : { ...p, id: pId };
        });
      } else {
        updatedPlates = [
          ...currentPlates,
          { id: `frac-tlc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ...payload }
        ];
      }

      const saved = await onChange({ ...columnData, fractionTlcPlates: updatedPlates });
      if (!saved?.success) { alert(saved?.error?.message || 'Chưa lưu được TLC phân đoạn.'); return; }
      if (fracModalSessionRef.current !== saveSession) return;
      if (keepOpenForNext) {
        fracSavingRef.current = false; setFracUploading(false);
        fracModalSessionRef.current += 1;
        setFracModalSessionKey(fracModalSessionRef.current);
        setEditingFracTlcId(null);
        const nextNum = updatedPlates.length + 1;
        setFracPlateName(`Bản #${nextNum}`);
        setFracSpottedInput('');
        setFracNotes('');
        const nowIso = new Date().toISOString();
        setFracOriginalTimestamp(nowIso);
        setFracCaptureDatetime(toLocalDatetimeInput(nowIso));
        setFracTimestampModified(false);
        setFracSlot('uv254');
        setFracPhoto254({ preview: null, file: null });
        setFracPhoto365({ preview: null, file: null });
        setFracPhotoReagent({ preview: null, file: null });
        setFracBatchToast(`✓ Đã lưu ${payload.name}! Sẵn sàng chụp Bản #${nextNum}`);
        setTimeout(() => setFracBatchToast(null), 3500);
      } else {
        handleCloseFracTlcModal();
      }
    } catch (error) {
      if (fracModalSessionRef.current === saveSession) alert(error.message || 'Không lưu được ảnh TLC.');

    } finally {
      if (fracModalSessionRef.current === saveSession) { fracSavingRef.current = false; setFracUploading(false); }
    }
  };

  const handleDeleteFracTlc = (id) => {
    if (window.confirm('Xóa bản mỏng kiểm tra phân đoạn này?')) {
      const currentPlates = Array.isArray(fractionTlcPlates)
        ? fractionTlcPlates
        : (fractionTlcPlates && typeof fractionTlcPlates === 'object' ? Object.values(fractionTlcPlates) : []);
      const updatedPlates = currentPlates.filter((p, idx) => (p.id || `frac-tlc-${idx + 1}`) !== id);
      onChange({
        ...columnData,
        fractionTlcPlates: updatedPlates
      });
    }
  };

  // Open Pooled Sample TLC Modal
  const handleOpenPoolTlc = (group) => {
    if (!group) return;
    poolModalSessionRef.current += 1;
    setPoolModalSessionKey(poolModalSessionRef.current);
    poolSavingRef.current = false;
    setPoolUploading(false);
    setPoolPhotoLoadingSlot(null);
    const targetIdx = (fractionGroups || []).indexOf(group);
    const gid = group.id || `group-${targetIdx >= 0 ? targetIdx : Date.now()}`;
    setActiveGroupId(gid);
    const existingTlc = group.tlc || {};
    const existingIso = group.tlc ? (existingTlc.timestamp || existingTlc.updatedAt || null) : new Date().toISOString();
    setPoolOriginalTimestamp(existingIso);
    setPoolCaptureDatetime(toLocalDatetimeInput(existingIso));
    setPoolTimestampModified(false);
    setPoolEluent(existingTlc.eluent || columnParams.eluentGradient || 'Hexan : EtOAc (3 : 1)');
    const isStandard = COMMON_STAINS.includes(existingTlc.stainName);
    if (isStandard) {
      setPoolStain(existingTlc.stainName);
      setCustomPoolStain('');
    } else if (existingTlc.stainName) {
      setPoolStain('Khác (Tự nhập)');
      setCustomPoolStain(existingTlc.stainName);
    } else {
      setPoolStain('Vanillin / H2SO4');
      setCustomPoolStain('');
    }
    setPoolPurity(existingTlc.purityVerdict || 'pure');
    setPoolNotes(existingTlc.notes || '');
    const img254 = existingTlc.images?.uv254 || null;
    const img365 = existingTlc.images?.uv365 || null;
    const imgReagent = existingTlc.images?.reagent || null;
    setPoolTlcSlot(img254 ? 'uv254' : img365 ? 'uv365' : imgReagent ? 'reagent' : 'uv254');
    setPoolPhoto254({ preview: img254, file: null });
    setPoolPhoto365({ preview: img365, file: null });
    setPoolPhotoReagent({ preview: imgReagent, file: null });
    setPoolTlcModalOpen(true);
  };

  // Save Pooled Sample TLC
  const handleSavePoolTlc = async () => {
    if (!activeGroupId || poolSavingRef.current || poolUploading || poolPhotoLoadingSlot) return;
    poolSavingRef.current = true;
    setPoolUploading(true);

    const targetGroupId = activeGroupId;
    const saveSession = poolModalSessionRef.current;

    try {
      let url254 = poolPhoto254.preview || '';
      if (poolPhoto254.file) {
        try {
          url254 = await uploadImage(poolPhoto254.file, 'pool_tlc_254');
        } catch (err) {
          throw err;
        }
      }

      let url365 = poolPhoto365.preview || '';
      if (poolPhoto365.file) {
        try {
          url365 = await uploadImage(poolPhoto365.file, 'pool_tlc_365');
        } catch (err) {
          throw err;
        }
      }

      let urlReagent = poolPhotoReagent.preview || '';
      if (poolPhotoReagent.file) {
        try {
          urlReagent = await uploadImage(poolPhotoReagent.file, 'pool_tlc_reagent');
        } catch (err) {
          throw err;
        }
      }

      const finalStain =
        poolStain === 'Khác (Tự nhập)'
          ? customPoolStain.trim() || 'Thuốc thử hiện màu'
          : poolStain;

      if (poolModalSessionRef.current !== saveSession) return;
      const resolvedPoolTimestamp = poolTimestampModified
        ? fromLocalDatetimeInput(poolCaptureDatetime, poolOriginalTimestamp)
        : poolOriginalTimestamp;

      const tlcData = {
        eluent: poolEluent,
        stainName: finalStain,
        purityVerdict: poolPurity,
        notes: poolNotes,
        images: {
          uv254: url254 || null,
          uv365: url365 || null,
          reagent: urlReagent || null
        },
        timestamp: resolvedPoolTimestamp,
        updatedAt: new Date().toISOString()
      };

      const updatedGroups = (fractionGroups || []).map((g, idx) => {
        const gid = g.id || `group-${idx}`;
        if (String(gid) === String(targetGroupId)) {
          const prevTs = g.tlc?.timestamp || g.tlc?.updatedAt;
          const finalTs = poolTimestampModified ? resolvedPoolTimestamp : (prevTs || resolvedPoolTimestamp);
          return { ...g, id: gid, tlc: { ...tlcData, timestamp: finalTs, updatedAt: new Date().toISOString() } };

        }
        return g;
      });

      const saved = await onChange({ ...columnData, fractionGroups: updatedGroups });
      if (!saved?.success) { alert(saved?.error?.message || 'Chưa lưu được TLC mẫu gộp.'); return; }
      if (poolModalSessionRef.current === saveSession) handleClosePoolTlcModal();
    } catch (error) {
      if (poolModalSessionRef.current === saveSession) alert(error.message || 'Không lưu được ảnh TLC mẫu gộp.');
    } finally {
      if (poolModalSessionRef.current === saveSession) { poolSavingRef.current = false; setPoolUploading(false); }
    }
  };

  // Keyboard shortcut handlers: Esc to close, Enter to save
  const handleSaveFracTlcRef = useRef();
  handleSaveFracTlcRef.current = handleSaveFracTlc;

  const handleSavePoolTlcRef = useRef();
  handleSavePoolTlcRef.current = handleSavePoolTlc;

  useDialogKeys({
    active: fracTlcModalOpen || poolTlcModalOpen || !!lightboxData,
    onClose: () => { if (lightboxData) setLightboxData(null); else if (fracTlcModalOpen) handleCloseFracTlcModal(); else handleClosePoolTlcModal(); },
    onConfirm: lightboxData ? undefined : () => { if (fracTlcModalOpen) handleSaveFracTlcRef.current?.(); else handleSavePoolTlcRef.current?.(); },
    busy: fracUploading || poolUploading || !!fracPhotoLoadingSlot || !!poolPhotoLoadingSlot
  });

  // Lightbox Zoom Handler
  const openLightbox = (images, title, subtitle, stainName) => {
    setLightboxData({
      images: {
        uv254: images?.uv254 || null,
        uv365: images?.uv365 || null,
        reagent: images?.reagent || null
      },
      activeType: images?.uv254 ? 'uv254' : images?.uv365 ? 'uv365' : 'reagent',
      title: title || 'Ảnh bản mỏng TLC',
      subtitle: subtitle || '',
      stainName: stainName || 'Thuốc thử'
    });
  };

  const getTubeColorClass = (pattern) => {
    switch (pattern) {
      case 'product':
        return 'bg-emerald-500 text-white border-emerald-600 ring-2 ring-emerald-300 font-bold';
      case 'impurity':
        return 'bg-amber-400 text-amber-950 border-amber-500 font-bold';
      case 'mixed':
        return 'bg-purple-500 text-white border-purple-600 font-bold';
      default:
        return 'bg-white hover:bg-slate-100 text-slate-600 border-slate-300';
    }
  };

  const currentNextTubeNumber =
    fractions && fractions.length > 0 ? Math.max(...fractions.map((f) => f.number)) + 1 : 1;

  const activeGroup = (fractionGroups || []).find(
    (g, idx) => String(g.id || `group-${idx}`) === String(activeGroupId)
  );

  const sortedFractionTlcEntries = sortFractionTlcNewestFirst(fractionTlcPlates);
  const sortedFractionGroups = sortFractionGroupsNewestFirst(fractionGroups);
  const headerSpcMass = Number(eppendorfYield?.productMass || 0);
  const headerYieldPct = Number(eppendorfYield?.yieldPercent || 0);

  return (
    <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden card-print">
      {tubes.some((t) => t.weighingError) && <p role="alert" className="p-3 text-rose-800">{tubes.filter((t) => t.weighingError).map((t) => `${t.label}: ${t.weighingError}`).join('; ')}</p>}
      {/* Header */}
      <div className="bg-slate-900 border-b border-slate-800 text-white p-3.5 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div
          onClick={toggleMainOpen}
          className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0 flex-1 cursor-pointer select-none"
        >
          <div className="p-2 sm:p-2.5 bg-amber-600 rounded-2xl shadow-md text-white flex-shrink-0 mt-0.5 sm:mt-0">
            <Filter className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="text-sm sm:text-lg font-bold text-white leading-snug">
                5. Sắc Ký Cột & Cân Cắn Eppendorf
              </h2>
              <span className="text-[11px] sm:text-xs bg-amber-500/20 text-amber-300 border border-amber-400/40 px-2 py-0.5 rounded-full font-mono tabular-nums font-semibold whitespace-nowrap flex-shrink-0">
                {fractions.length} ống
              </span>
              {(headerSpcMass > 0 || headerYieldPct > 0) && (
                <span className="text-[11px] sm:text-xs bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 px-2 py-0.5 rounded-full font-mono tabular-nums font-bold whitespace-nowrap flex-shrink-0">
                  {formatDecimal(headerSpcMass)} {massUnit} · {formatDecimal(headerYieldPct)}%
                </span>
              )}
            </div>
            <p className="text-[11px] sm:text-xs text-slate-300 mt-0.5 line-clamp-1 sm:line-clamp-none">
              Hứng phân đoạn (F1, F2...), chấm TLC kiểm tra, gộp mẫu và cân khối lượng sản phẩm
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 no-print flex-shrink-0 ml-auto">
          {isMainOpen && (
            <div className="hidden lg:flex items-center gap-2 bg-slate-800/90 px-3 py-1.5 rounded-2xl border border-slate-700">
              <button
                type="button"
                onClick={handleAddNextTube}
                className="bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-xs font-bold px-3 py-1.5 rounded-xl flex items-center gap-1 shadow-sm transition-all min-h-[38px] cursor-pointer whitespace-nowrap"
                title="Thêm ống tiếp theo vào giá hứng"
              >
                <Plus className="w-4 h-4" />
                <span>+ Hứng F{currentNextTubeNumber}</span>
              </button>

              <button
                type="button"
                onClick={handleRemoveLastTube}
                disabled={fractions.length <= 1}
                className="bg-slate-700 hover:bg-slate-600 disabled:opacity-40 text-slate-200 text-xs px-2.5 py-1.5 rounded-xl flex items-center gap-1 transition-all min-h-[38px] cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                title="Bớt 1 ống cuối"
              >
                <Minus className="w-3.5 h-3.5" />
                <span>Bớt</span>
              </button>

              <div className="w-px h-5 bg-slate-600 mx-0.5"></div>
              <span className="text-xs text-slate-300 font-medium whitespace-nowrap">Tổng:</span>
              <input
                type="number"
                min="1"
                max="200"
                value={totalFractions}
                onChange={(e) => handleFractionCountChange(e.target.value)}
                className="w-14 bg-slate-900 text-indigo-300 font-mono tabular-nums font-bold text-center border border-slate-600 rounded-lg py-1 px-1 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-400"
                title="Nhập trực tiếp tổng số ống"
              />
              <span className="text-xs text-slate-400 font-mono">ống</span>
            </div>
          )}

          <CollapseToggleButton
            isOpen={isMainOpen}
            onToggle={toggleMainOpen}
            controlsId="panel-column"
            label="Mục 5. Sắc Ký Cột & Cân Cắn Eppendorf"
            variant="dark"
          />
        </div>

        {/* Dynamic Tube Action Bar on Mobile/Tablet (only when expanded) */}
        {isMainOpen && (
          <div className="flex lg:hidden items-center justify-between sm:justify-end gap-2 no-print bg-slate-800/90 px-3 py-1.5 rounded-2xl border border-slate-700 w-full">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleAddNextTube}
                className="bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-xs font-bold px-3 py-1.5 rounded-xl flex items-center gap-1 shadow-sm transition-all min-h-[38px] cursor-pointer whitespace-nowrap"
                title="Thêm ống tiếp theo vào giá hứng"
              >
                <Plus className="w-4 h-4" />
                <span>+ Hứng F{currentNextTubeNumber}</span>
              </button>

              <button
                type="button"
                onClick={handleRemoveLastTube}
                disabled={fractions.length <= 1}
                className="bg-slate-700 hover:bg-slate-600 disabled:opacity-40 text-slate-200 text-xs px-2.5 py-1.5 rounded-xl flex items-center gap-1 transition-all min-h-[38px] cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                title="Bớt 1 ống cuối"
              >
                <Minus className="w-3.5 h-3.5" />
                <span>Bớt</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="w-px h-5 bg-slate-600 mx-0.5 hidden sm:block"></div>
              <span className="text-xs text-slate-300 font-medium whitespace-nowrap">Tổng:</span>
              <input
                type="number"
                min="1"
                max="200"
                value={totalFractions}
                onChange={(e) => handleFractionCountChange(e.target.value)}
                className="w-14 bg-slate-900 text-indigo-300 font-mono tabular-nums font-bold text-center border border-slate-600 rounded-lg py-1 px-1 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-400"
                title="Nhập trực tiếp tổng số ống"
              />
              <span className="text-xs text-slate-400 font-mono">ống</span>
            </div>
          </div>
        )}
      </div>

      {isMainOpen && (
      <div id="panel-column" className="p-4 sm:p-6 space-y-6">
        {/* Column Setup Parameters & Eluent Mode Selector */}
        <div className="bg-slate-50 p-4 sm:p-5 rounded-3xl border border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 pb-3">
            <div
              onClick={toggleParamsOpen}
              className="cursor-pointer select-none min-w-0 flex-1"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-teal-600 flex-shrink-0" />
                  <span>Thông số cột & Hệ dung môi giải hấp</span>
                </h3>
                {!isParamsOpen && columnParams.eluentGradient && (
                  <span className="text-[11px] font-mono bg-white border border-slate-200 text-teal-800 px-2 py-0.5 rounded-full">
                    {columnParams.eluentGradient}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Chọn chạy cố định 1 hệ hoặc chạy gradient tăng dần độ phân cực
              </p>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              {isParamsOpen && (
                <div className="inline-flex rounded-xl bg-slate-200/90 p-1 text-xs font-bold shadow-xs">
                  <button
                    type="button"
                    onClick={() => handleUpdateEluentMode('isocratic')}
                    className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                      currentEluentMode === 'isocratic'
                        ? 'bg-white text-teal-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>Hệ cố định</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateEluentMode('gradient')}
                    className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                      currentEluentMode === 'gradient'
                        ? 'bg-white text-teal-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>Hệ Gradient</span>
                  </button>
                </div>
              )}

              <CollapseToggleButton
                isOpen={isParamsOpen}
                onToggle={toggleParamsOpen}
                controlsId="panel-column-params"
                label="Thông số cột & Hệ dung môi giải hấp"
                variant="light"
              />
            </div>
          </div>

          {isParamsOpen && (
            <div id="panel-column-params" className="space-y-4">

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
            {/* Silica Mass */}
            <div className="sm:col-span-3">
              <div className="flex items-center justify-between gap-1 mb-1">
                <span className="font-semibold text-slate-700">Khối lượng Silicagel (g):</span>
                {crudeMass > 0 && (
                  <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                    Cắn: {formatDecimal(crudeMass)}{massUnit}
                  </span>
                )}
              </div>
              <DecimalInput
                type="text"
                inputMode="decimal"
                value={columnParams.silicaMass ?? ''}
                onChange={(e) =>
                  onChange({
                    ...columnData,
                    columnParams: { ...columnParams, silicaMass: e.target.value.replace(/[^0-9.,]/g, '') }
                  })
                }
                placeholder="VD: 30"
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold tabular-nums focus:outline-none focus:border-teal-600 min-h-[42px]"
              />
              <div className="flex flex-wrap items-center gap-1 mt-1.5 no-print">
                <span className="text-[10px] font-semibold text-slate-500">Tính từ cắn:</span>
                {[
                  { mult: 25, label: '×25 (Dễ tách)' },
                  { mult: 30, label: '×30 (Chuẩn)' },
                  { mult: 40, label: '×40 (Khó tách)' }
                ].map((opt) => (
                  <button
                    key={opt.mult}
                    type="button"
                    onClick={() => {
                      const baseG = crudeMass > 0 ? (massUnit === 'mg' ? crudeMass / 1000 : crudeMass) : 1.0;
                      const calcSilica = baseG * opt.mult;
                      let recCol = '2.0 cm x 30 cm';
                      if (calcSilica <= 15) recCol = '1.5 cm x 25 cm';
                      else if (calcSilica <= 35) recCol = '2.0 cm x 30 cm';
                      else if (calcSilica <= 70) recCol = '3.0 cm x 35 cm';
                      else recCol = '4.0 cm x 40 cm';
                      onChange({
                        ...columnData,
                        columnParams: {
                          ...columnParams,
                          silicaMass: String(calcSilica),
                          columnSize: recCol
                        }
                      });
                    }}
                    className="text-[10px] font-bold bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 px-1.5 py-0.5 rounded-md cursor-pointer transition-colors"
                    title="Tự động tính khối lượng Silicagel theo khối lượng cắn thô và gợi ý đường kính cột"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Column Size */}
            <div className="sm:col-span-3">
              <span className="font-semibold text-slate-700 block mb-1">Kích thước cột (ĐK x Cao):</span>
              <input
                type="text"
                value={columnParams.columnSize || ''}
                onChange={(e) =>
                  onChange({
                    ...columnData,
                    columnParams: { ...columnParams, columnSize: e.target.value }
                  })
                }
                placeholder="VD: 2.0 cm x 30 cm"
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 focus:outline-none focus:border-teal-600 min-h-[42px]"
              />
              <div className="flex flex-wrap items-center gap-1 mt-1.5 no-print">
                {['1.5 cm x 25 cm', '2.0 cm x 30 cm', '3.0 cm x 35 cm'].map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...columnData,
                        columnParams: { ...columnParams, columnSize: sz }
                      })
                    }
                    className="text-[10px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded-md cursor-pointer transition-colors"
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            {/* Eluent Fields depending on Mode */}
            {currentEluentMode === 'isocratic' ? (
              <>
                {/* Isocratic: Solvent System + Ratio */}
                <div className="sm:col-span-4">
                  <span className="font-semibold text-slate-700 block mb-1">Hệ dung môi cố định:</span>
                  <input
                    type="text"
                    value={currentIsocraticSystem}
                    onChange={(e) => handleUpdateIsocratic(e.target.value, currentIsocraticRatio)}
                    placeholder="VD: Hexan : EtOAc"
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-semibold text-slate-900 focus:outline-none focus:border-teal-600 min-h-[42px]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <span className="font-semibold text-slate-700 block mb-1">Tỉ lệ (V : V):</span>
                  <input
                    type="text"
                    value={currentIsocraticRatio}
                    onChange={(e) => handleUpdateIsocratic(currentIsocraticSystem, e.target.value)}
                    placeholder="VD: 4 : 1"
                    className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-mono font-bold text-center text-teal-800 focus:outline-none focus:border-teal-600 min-h-[42px]"
                  />
                </div>
              </>
            ) : (
              <>
                {/* Gradient: From System A -> To System B */}
                <div className="sm:col-span-3">
                  <span className="font-semibold text-slate-700 block mb-1 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-teal-500"></span>
                    Từ hệ (Bắt đầu):
                  </span>
                  <input
                    type="text"
                    value={currentGradientStart}
                    onChange={(e) => handleUpdateGradient(e.target.value, currentGradientEnd)}
                    placeholder="VD: Hexan : EtOAc (9 : 1)"
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono text-slate-900 focus:outline-none focus:border-teal-600 min-h-[42px]"
                  />
                </div>

                <div className="sm:col-span-3">
                  <span className="font-semibold text-slate-700 block mb-1 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                    Đến hệ (Tăng phân cực):
                  </span>
                  <input
                    type="text"
                    value={currentGradientEnd}
                    onChange={(e) => handleUpdateGradient(currentGradientStart, e.target.value)}
                    placeholder="VD: Hexan : EtOAc (4 : 1)"
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono text-slate-900 focus:outline-none focus:border-teal-600 min-h-[42px]"
                  />
                </div>
              </>
            )}
          </div>

          {/* Quick Solvent System Presets & Output String Display */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-200/80">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">Gợi ý nhanh:</span>
              {[
                { label: 'Hexan : EtOAc (9:1)', system: 'Hexan : EtOAc', ratio: '9 : 1' },
                { label: 'Hexan : EtOAc (4:1)', system: 'Hexan : EtOAc', ratio: '4 : 1' },
                { label: 'Hexan : EtOAc (3:1)', system: 'Hexan : EtOAc', ratio: '3 : 1' },
                { label: 'Hexan : EtOAc (1:1)', system: 'Hexan : EtOAc', ratio: '1 : 1' },
                { label: 'DCM : MeOH (95:5)', system: 'DCM : MeOH', ratio: '95 : 5' },
                { label: 'Pet. Ether : Acetone (5:1)', system: 'Petroleum Ether : Acetone', ratio: '5 : 1' }
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleApplyEluentPreset(preset)}
                  className="text-[11px] bg-white hover:bg-slate-100 hover:text-teal-800 hover:border-teal-300 text-slate-600 px-2.5 py-1 rounded-lg border border-slate-200 transition-colors cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Current Eluent Summary Pill */}
            <div className="text-[11px] bg-white border border-slate-200 px-2.5 py-1 rounded-lg font-mono flex items-center gap-1.5 text-slate-700">
              <span className="text-slate-400">Hệ hiện tại:</span>
              <strong className="text-teal-800">{columnParams.eluentGradient || 'Chưa thiết lập'}</strong>
            </div>
          </div>
            </div>
          )}
        </div>

        {/* 1. DYNAMIC TEST TUBE RACK & GRID */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div
              onClick={toggleRackOpen}
              className="cursor-pointer select-none min-w-0 flex-1"
            >
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
                <Grid className="w-4 h-4 text-indigo-600" />
                <span>Giá Ống Nghiệm Hứng Phân Đoạn ({fractions.length} ống)</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5 no-print">
                Chạm trực tiếp vào từng ống để đánh dấu nhanh: <strong>Trống (-) ➔ SPC ➔ TẠP ➔ LẪN ➔ Bỏ (đỏ)</strong>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              {isRackOpen && (
                <>
                  <span className="flex items-center gap-1.5 text-slate-600">
                    <span className="w-3 h-3 rounded-full bg-white border border-slate-300"></span> Trống (-)
                  </span>
                  <span className="flex items-center gap-1.5 text-emerald-700 font-semibold">
                    <span className="w-3 h-3 rounded-full bg-emerald-500"></span> SPC (Chính)
                  </span>
                  <span className="flex items-center gap-1.5 text-amber-700 font-semibold">
                    <span className="w-3 h-3 rounded-full bg-amber-500"></span> SPP / TẠP
                  </span>
                  <span className="flex items-center gap-1.5 text-violet-700 font-semibold">
                    <span className="w-3 h-3 rounded-full bg-violet-500"></span> LẪN
                  </span>
                  <span className="flex items-center gap-1.5 text-rose-700 font-semibold"><span className="w-3 h-3 rounded-full bg-rose-600"></span> Bỏ (giữ số ống)</span>
                </>
              )}
              <CollapseToggleButton
                isOpen={isRackOpen}
                onToggle={toggleRackOpen}
                controlsId="panel-column-rack"
                label="Giá Ống Nghiệm Hứng Phân Đoạn"
                variant="light"
              />
            </div>
          </div>

          {/* Test Tube Grid with Synchronized Group Color & Quick-Tap Spot Pattern */}
          {isRackOpen && (
          <div id="panel-column-rack" className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2 p-3.5 bg-slate-50 rounded-2xl border border-slate-200">
            {fractions.map((f) => {
              const matchingGroup = (fractionGroups || []).find((g) => {
                const nums = Array.isArray(g.fractionNumbers)
                  ? g.fractionNumbers
                  : (g.fractionNumbers && typeof g.fractionNumbers === 'object' ? Object.values(g.fractionNumbers) : []);
                return nums.map(Number).includes(Number(f.number)) || String(g.id) === String(f.group);
              });
              const tag = matchingGroup?.tag || f.groupTag;
              const color = matchingGroup?.color || f.groupColor;
              const isGrouped = !f.discarded && Boolean(matchingGroup || f.group);
              const discardedLabel = f.discarded ? ' (bỏ)' : '';
              const pattern = f.spotPattern || 'empty';

              let ungroupedCardStyle = 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300';
              let ungroupedBadge = <span className="text-[10px] text-slate-400 leading-none mt-1">-</span>;

              if (!isGrouped) {
                if (f.discarded || pattern === 'discarded') {
                  ungroupedCardStyle = 'bg-rose-100 border-rose-500 text-rose-900 font-bold';
                  ungroupedBadge = <span className="text-[10px] font-extrabold uppercase rounded-full px-2 py-1 bg-rose-600 text-white mt-1">Bỏ</span>;
                } else if (pattern === 'product') {
                  ungroupedCardStyle = 'bg-emerald-50/90 border-emerald-400 text-emerald-900 font-bold';
                  ungroupedBadge = (
                    <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded-full bg-emerald-600 text-white mt-1 shadow-xs">
                      SPC
                    </span>
                  );
                } else if (pattern === 'impurity') {
                  ungroupedCardStyle = 'bg-amber-50/90 border-amber-400 text-amber-900 font-bold';
                  ungroupedBadge = (
                    <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded-full bg-amber-600 text-white mt-1 shadow-xs">
                      TẠP
                    </span>
                  );
                } else if (pattern === 'mixed') {
                  ungroupedCardStyle = 'bg-violet-50/90 border-violet-400 text-violet-900 font-bold';
                  ungroupedBadge = (
                    <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded-full bg-violet-600 text-white mt-1 shadow-xs">
                      LẪN
                    </span>
                  );
                }
              }

              return (
                <div key={f.number} className="relative group">
                  <div
                    role="button"
                    tabIndex={0}
                    id={'tube-'+f.number}
                    onFocus={()=>onFractionTouched?.(f.number)}
                    onClick={() => {onFractionTouched?.(f.number); toggleFractionState(f.number);}}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleFractionState(f.number);
                      }
                    }}
                    className={`w-full flex flex-col items-center justify-center p-2 rounded-xl border text-xs shadow-xs min-h-[56px] select-none transition-all cursor-pointer active:scale-95 ${
                      isGrouped ? 'border-2 font-bold' : ungroupedCardStyle
                    }`}
                    style={
                      isGrouped && color
                        ? {
                            backgroundColor: `${color}18`,
                            borderColor: color,
                            color: '#1e293b'
                          }
                        : {}
                    }
                    title={
                      isGrouped
                        ? `Ống F${f.number}: Thuộc nhóm "${matchingGroup?.name || 'Đã gộp'}" (${tag === 'spc' ? 'Sản phẩm chính' : 'Sản phẩm phụ'})`
                        : `Ống F${f.number}: Chạm để đổi trạng thái (Trống ➔ SPC ➔ TẠP ➔ LẪN ➔ Bỏ ➔ Trống)`
                    }
                  >
                    <span
                      className="font-mono font-bold text-xs"
                      style={isGrouped && color ? { color: color } : {}}
                    >
                      F{f.number}{f.discarded ? " (bỏ)" : ""}
                    </span>

                    {isGrouped ? (
                      <span
                        className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded-full text-white mt-1 shadow-xs"
                        style={{ backgroundColor: color || '#10b981' }}
                      >
                        {tag === 'spc' ? 'SPC' : tag === 'spp' ? 'SPP' : (tag || 'GỘP')}
                      </span>
                    ) : (
                      ungroupedBadge
                    )}
                  </div>

                  {fractions.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteSpecificTube(f.number);
                      }}
                      className="mt-1 w-full flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:border-rose-300 hover:text-rose-700 py-2 no-print cursor-pointer"
                      title={`Xóa F${f.number} thêm nhầm`}
                    >
                      <X className="w-3 h-3" />
                      <span className="text-[10px]">Xóa</span>
                    </button>
                  )}
                </div>
              );
            })}

            {/* Append Next Tube Slot Button */}
            <button
              type="button"
              onClick={handleAddNextTube}
              className="flex flex-col items-center justify-center p-2 rounded-xl border-2 border-dashed border-indigo-300 hover:border-indigo-500 hover:bg-indigo-50 text-indigo-700 transition-all min-h-[56px] cursor-pointer group no-print"
              title="Bấm để hứng ống tiếp theo"
            >
              <Plus className="w-4 h-4 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] font-bold mt-0.5">+ F{currentNextTubeNumber}</span>
            </button>
          </div>
          )}
        </div>

        {/* 2. FRACTION TLC PLATES MANAGER (Sorted Newest -> Oldest) */}
        <div className="bg-slate-50 border border-slate-200 rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div
              onClick={toggleFracTlcOpen}
              className="cursor-pointer select-none min-w-0 flex-1"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <Camera className="w-5 h-5 text-indigo-600 flex-shrink-0" />
                  <span>Bản Mỏng Kiểm Tra Phân Đoạn</span>
                </h3>
                {sortedFractionTlcEntries.length > 0 && (
                  <span className="bg-indigo-100 text-indigo-800 text-[11px] font-mono tabular-nums font-bold px-2.5 py-0.5 rounded-full">
                    {sortedFractionTlcEntries.length} bản sắc ký
                  </span>
                )}
                {sortedFractionTlcEntries.length > 1 && (
                  <span className="bg-white border border-slate-200 text-slate-600 text-[11px] font-medium px-2 py-0.5 rounded-full">
                    Mới nhất ➔ Cũ nhất
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Chụp nhiều bản sắc ký (Bản #1, #2, #3...) kèm danh sách ống đã chấm để kiểm tra toàn diện cột
              </p>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              {isFracTlcOpen && (
                <button
                  type="button"
                  onClick={handleOpenAddFracTlc}
                  className="hidden sm:flex bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white font-bold text-xs sm:text-sm px-4 py-2.5 rounded-2xl items-center justify-center gap-2 shadow-md cursor-pointer transition-all min-h-[44px] no-print"
                >
                  <Plus className="w-4 h-4" />
                  <span>Chấm bản sắc ký #{sortedFractionTlcEntries.length + 1}</span>
                </button>
              )}

              <CollapseToggleButton
                isOpen={isFracTlcOpen}
                onToggle={toggleFracTlcOpen}
                controlsId="panel-column-fraction-tlc"
                label="Bản Mỏng Kiểm Tra Phân Đoạn"
                variant="light"
              />
            </div>

            {isFracTlcOpen && (
              <button
                type="button"
                onClick={handleOpenAddFracTlc}
                className="flex sm:hidden bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white font-bold text-xs px-4 py-2.5 rounded-2xl items-center justify-center gap-2 shadow-md cursor-pointer transition-all min-h-[44px] w-full no-print"
              >
                <Plus className="w-4 h-4" />
                <span>Chấm bản sắc ký #{sortedFractionTlcEntries.length + 1}</span>
              </button>
            )}
          </div>

          {/* List of Fraction TLC Cards (Sorted Newest -> Oldest while keeping original Bản #N name) */}
          {isFracTlcOpen && (
          <div id="panel-column-fraction-tlc">
          {sortedFractionTlcEntries.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {sortedFractionTlcEntries.map(({ plate, plateId, displayName }, displayIndex) => {
                const isNewestFracPlate = displayIndex === 0 && sortedFractionTlcEntries.length > 1;
                const safePlate = { ...plate, id: plateId, name: displayName };
                const img254 = plate.images?.uv254 || null;
                const img365 = plate.images?.uv365 || null;
                const imgReagent = plate.images?.reagent || null;
                const defaultTab = img254 ? 'uv254' : img365 ? 'uv365' : imgReagent ? 'reagent' : 'uv254';
                const currentTab = activeTabPerFracTlc[plateId] || defaultTab;

                let activeImg = null;
                if (currentTab === 'uv254') activeImg = img254;
                else if (currentTab === 'uv365') activeImg = img365;
                else if (currentTab === 'reagent') activeImg = imgReagent;

                return (
                  <div
                    key={plateId}
                    className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden flex flex-col justify-between"
                  >
                    {/* Header */}
                    <div className="p-3 bg-slate-900 text-white flex items-center justify-between gap-2">
                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-1.5 overflow-hidden">
                          <span className="bg-amber-400/20 text-amber-300 border border-amber-400/30 text-[10px] font-extrabold px-1.5 py-0.5 rounded-md flex-shrink-0">
                            {displayName}
                          </span>
                          {isNewestFracPlate && (
                            <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-bold px-1.5 py-0.5 rounded-md flex-shrink-0">
                              Mới nhất
                            </span>
                          )}
                          <span className="font-mono font-bold text-xs text-amber-100 truncate" title={`Ống đã chấm: ${plate.spottedFractions}`}>
                            {plate.spottedFractions}
                          </span>
                        </div>
                        {plate.timestamp && (
                          <span className="text-[10px] text-slate-400 font-medium flex items-center gap-1 mt-1">
                            <Calendar className="w-2.5 h-2.5 text-slate-400 flex-shrink-0" />
                            <span>{formatTlcTimestamp(plate.timestamp)}</span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 no-print">
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadTlcImages(
                              plate.images,
                              `TLC_PhanDoan_${plate.spottedFractions?.replace(/[^a-zA-Z0-9]/g, '_') || 'frac'}`,
                              plate.stainName
                            )
                          }
                          className="text-slate-400 hover:text-indigo-400 p-1.5 rounded-lg min-h-[36px] min-w-[36px] flex items-center justify-center cursor-pointer transition-colors"
                          title="Tải tất cả ảnh của bản mỏng này"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEditFracTlc(safePlate)}
                          className="text-slate-400 hover:text-indigo-400 p-1.5 rounded-lg min-h-[36px] min-w-[36px] flex items-center justify-center cursor-pointer"
                          title="Sửa bản mỏng này"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFracTlc(plateId)}
                          className="text-slate-400 hover:text-rose-400 p-1.5 rounded-lg min-h-[36px] min-w-[36px] flex items-center justify-center cursor-pointer"
                          title="Xóa bản mỏng này"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* 3 Photos Selector Tabs */}
                    <div className="bg-slate-950 p-1 flex items-center gap-1 border-b border-slate-800">
                      <button
                        type="button"
                        onClick={() => setActiveTabPerFracTlc({ ...activeTabPerFracTlc, [plateId]: 'uv254' })}
                        className={`flex-1 py-1.5 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[38px] ${
                          currentTab === 'uv254' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <Sun className="w-3 h-3" />
                        <span>UV 254</span>
                        {img254 && <span className="w-1.5 h-1.5 rounded-full bg-emerald-300"></span>}
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveTabPerFracTlc({ ...activeTabPerFracTlc, [plateId]: 'uv365' })}
                        className={`flex-1 py-1.5 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[38px] ${
                          currentTab === 'uv365' ? 'bg-violet-600 text-white shadow-sm' : 'text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <Moon className="w-3 h-3" />
                        <span>UV 365</span>
                        {img365 && <span className="w-1.5 h-1.5 rounded-full bg-violet-300"></span>}
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveTabPerFracTlc({ ...activeTabPerFracTlc, [plateId]: 'reagent' })}
                        className={`flex-1 py-1.5 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[38px] truncate ${
                          currentTab === 'reagent' ? 'bg-amber-600 text-white shadow-sm' : 'text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <Droplet className="w-3 h-3 flex-shrink-0" />
                        <span className="truncate">Thuốc thử</span>
                        {imgReagent && <span className="w-1.5 h-1.5 rounded-full bg-amber-300 flex-shrink-0"></span>}
                      </button>
                    </div>

                    {/* Active Photo Box */}
                    <div className="relative bg-slate-950 aspect-[4/3] flex items-center justify-center overflow-hidden">
                      {activeImg ? (
                        <img
                          src={activeImg}
                          alt="Fraction TLC"
                          className="w-full h-full object-contain cursor-pointer active:scale-95 transition-transform"
                          onClick={() =>
                            openLightbox(
                              plate.images,
                              `TLC Phân Đoạn: ${plate.spottedFractions}`,
                              `Hệ: ${plate.eluent || ''}`,
                              plate.stainName
                            )
                          }
                        />
                      ) : (
                        <div className="text-center p-4 text-slate-500">
                          <Camera className="w-8 h-8 mx-auto mb-1 opacity-30 text-indigo-400" />
                          <span className="text-xs text-slate-400">Chưa có ảnh cho vị trí này</span>
                        </div>
                      )}

                      {/* Zoom button */}
                      {activeImg && (
                        <button
                          type="button"
                          onClick={() =>
                            openLightbox(
                              plate.images,
                              `TLC Phân Đoạn: ${plate.spottedFractions}`,
                              `Hệ: ${plate.eluent || ''}`,
                              plate.stainName
                            )
                          }
                          className="absolute bottom-2 right-2 p-2 bg-slate-900/80 hover:bg-slate-900 text-white rounded-xl backdrop-blur-sm no-print min-h-[38px] min-w-[38px] flex items-center justify-center"
                          title="Phóng to ảnh"
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Details */}
                    <div className="p-3 space-y-2 text-xs text-slate-700 bg-white">
                      <div className="flex items-center justify-between font-mono text-[11px] text-slate-500">
                        <span>Hệ: <strong className="text-slate-800">{plate.eluent}</strong></span>
                        <span>Hiện: <strong className="text-amber-800">{plate.stainName}</strong></span>
                      </div>
                      {plate.notes && (
                        <div className="bg-amber-50 p-2 rounded-xl border border-amber-200 text-amber-950 font-medium">
                          <strong className="text-amber-900 block mb-0.5">Nhận xét:</strong>
                          {plate.notes}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {/* Add Next Plate Card */}
              <button
                type="button"
                onClick={handleOpenAddFracTlc}
                className="min-h-[220px] rounded-3xl border-2 border-dashed border-indigo-200 hover:border-indigo-500 bg-white/70 hover:bg-indigo-50/50 p-5 flex flex-col items-center justify-center gap-2.5 transition-all cursor-pointer group text-center no-print"
                title="Bấm để chấm thêm bản sắc ký tiếp theo"
              >
                <div className="w-12 h-12 rounded-2xl bg-indigo-100 group-hover:bg-indigo-600 text-indigo-600 group-hover:text-white flex items-center justify-center transition-all shadow-xs">
                  <Plus className="w-6 h-6 group-hover:scale-110 transition-transform" />
                </div>
                <div className="space-y-0.5">
                  <span className="font-bold text-xs sm:text-sm text-slate-800 group-hover:text-indigo-700 block">
                    + Chấm thêm bản sắc ký
                  </span>
                  <span className="text-[11px] text-slate-500 block">
                    (Thêm Bản #{sortedFractionTlcEntries.length + 1} cho các ống tiếp theo)
                  </span>
                </div>
              </button>
            </div>
          ) : (
            <div className="text-center py-8 border-2 border-dashed border-slate-300 rounded-2xl bg-white space-y-2">
              <Camera className="w-10 h-10 mx-auto text-slate-300" />
              <p className="text-xs font-bold text-slate-700">Chưa có bản sắc ký kiểm tra phân đoạn nào</p>
              <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                Chấm các phân đoạn theo từng bản (Bản #1, #2, #3...) và chụp ảnh UV/thuốc thử để theo dõi chất
              </p>
              <button
                type="button"
                onClick={handleOpenAddFracTlc}
                className="bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white text-xs font-bold px-4 py-2.5 rounded-xl inline-flex items-center gap-1.5 shadow-sm cursor-pointer mt-1"
              >
                <Plus className="w-4 h-4" /> Chấm bản sắc ký đầu tiên (#1)
              </button>
            </div>
          )}
          </div>
          )}
        </div>

        {/* 3. FRACTION POOLING & POOLED SAMPLE TLC */}
        <div className="bg-slate-50 border border-slate-200 p-4 sm:p-5 rounded-3xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div
              onClick={togglePoolingOpen}
              className="cursor-pointer select-none min-w-0 flex-1"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <Layers className="w-5 h-5 text-teal-600" />
                  <span>Gộp Phân Đoạn & TLC Mẫu Gộp</span>
                </h3>
                {sortedFractionGroups.length > 0 && (
                  <span className="bg-teal-100 text-teal-800 text-[11px] font-mono tabular-nums font-bold px-2.5 py-0.5 rounded-full">
                    {sortedFractionGroups.length} nhóm gộp
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Gộp các ống chứa cùng một chất và chấm TLC kiểm tra lại trước khi cô quay
              </p>
            </div>

            <CollapseToggleButton
              isOpen={isPoolingOpen}
              onToggle={togglePoolingOpen}
              controlsId="panel-column-pooling"
              label="Gộp Phân Đoạn & TLC Mẫu Gộp"
              variant="light"
            />
          </div>

          {isPoolingOpen && (
            <div id="panel-column-pooling" className="space-y-4">

          {/* Group Builder Inputs */}
          <div className="space-y-3 no-print bg-white p-4 rounded-2xl border border-indigo-100 shadow-sm">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-5">
                <label className="text-xs font-bold text-slate-700 block mb-1">Tên mẫu gộp:</label>
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder={groupTag === 'spc' ? 'VD: Sản phẩm chính F8-F15...' : 'VD: Sản phẩm phụ F1-F4...'}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none min-h-[42px]"
                />
              </div>

              {/* Tag Selection: spc vs spp */}
              <div className="sm:col-span-4">
                <label className="text-xs font-bold text-slate-700 block mb-1">Phân loại mẫu gộp:</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGroupTag('spc');
                      if (groupColor === '#f59e0b') setGroupColor('#10b981');
                    }}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all min-h-[42px] cursor-pointer border ${
                      groupTag === 'spc'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-500 ring-2 ring-emerald-200 shadow-xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
                    <span>spc (Chính)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setGroupTag('spp');
                      if (groupColor === '#10b981') setGroupColor('#f59e0b');
                    }}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all min-h-[42px] cursor-pointer border ${
                      groupTag === 'spp'
                        ? 'bg-amber-50 text-amber-700 border-amber-500 ring-2 ring-amber-200 shadow-xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
                    <span>spp (Phụ)</span>
                  </button>
                </div>
              </div>

              {/* Range: From / To */}
              <div className="sm:col-span-3 flex items-center gap-2">
                <div className="flex-1">
                  <label className="text-xs font-bold text-slate-700 block mb-1">Từ ống:</label>
                  <input
                    type="number"
                    min="1"
                    max={totalFractions}
                    value={fromFraction}
                    onChange={(e) => setFromFraction(parseInt(e.target.value, 10) || 1)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2 py-2 text-xs font-mono font-bold text-center focus:outline-none min-h-[42px]"
                  />
                </div>
                <div className="flex-1">
                  <label className="text-xs font-bold text-slate-700 block mb-1">Đến ống:</label>
                  <input
                    type="number"
                    min="1"
                    max={totalFractions}
                    value={toFraction}
                    onChange={(e) => setToFraction(parseInt(e.target.value, 10) || 1)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2 py-2 text-xs font-mono font-bold text-center focus:outline-none min-h-[42px]"
                  />
                </div>
              </div>
            </div>

            {/* Color Palette Picker & Action Button */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-700">Màu nhóm trên giá ống:</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {FRACTION_COLOR_PALETTE.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setGroupColor(c.hex)}
                      className={`w-6 h-6 rounded-full transition-transform cursor-pointer border border-white shadow-xs ${
                        groupColor === c.hex ? 'scale-125 ring-2 ring-indigo-500 ring-offset-1' : 'hover:scale-110 opacity-80'
                      }`}
                      style={{ backgroundColor: c.hex }}
                      title={c.name}
                    />
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleAddGroup}
                  className="bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white font-bold text-xs py-2 px-3.5 rounded-xl shadow-sm flex items-center justify-center gap-1.5 min-h-[40px] cursor-pointer"
                  title="Gộp các ống đã chọn vào danh sách"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ Gộp nhóm</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddGroupAndOpenTlc}
                  className="bg-teal-600 hover:bg-teal-700 active:bg-teal-800 text-white font-bold text-xs py-2 px-3.5 rounded-xl shadow-sm flex items-center justify-center gap-1.5 min-h-[40px] cursor-pointer"
                  title="Gộp các ống đã chọn và mở ngay màn hình chấm sắc ký TLC mẫu gộp"
                >
                  <Camera className="w-4 h-4" />
                  <span>+ Gộp & Chấm TLC ngay</span>
                </button>
              </div>
            </div>
          </div>

          {/* List of Active Pooled Groups with Dedicated Pooled TLC Tracker (Sorted Newest -> Oldest) */}
          {sortedFractionGroups.length > 0 ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Các Bộ Gộp Mẫu Đang Có ({sortedFractionGroups.length}):
                </span>
                {sortedFractionGroups.length > 1 && (
                  <span className="text-[11px] text-slate-500 font-medium">
                    Sắp xếp: Mới nhất ➔ Cũ nhất
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {sortedFractionGroups.map((g) => {
                  const tlc = g.tlc || {};
                  const img254 = tlc.images?.uv254 || null;
                  const img365 = tlc.images?.uv365 || null;
                  const imgReagent = tlc.images?.reagent || null;
                  const defaultGroupTab = img254 ? 'uv254' : img365 ? 'uv365' : imgReagent ? 'reagent' : 'uv254';
                  const currentGroupTab = activeTabPerPoolGroup[g.id] || defaultGroupTab;
                  const activePoolImg =
                    currentGroupTab === 'uv254' ? img254 : currentGroupTab === 'uv365' ? img365 : imgReagent;

                  return (
                    <div
                      key={g.id}
                      className="bg-white border border-slate-200 p-4 rounded-3xl shadow-sm space-y-3 flex flex-col justify-between"
                    >
                      {/* Group Header & Editable Name */}
                      <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                        <div className="flex-1">
                          <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
                            {/* Color Dot & Tag Pill */}
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-white shadow-xs flex-shrink-0"
                              style={{ backgroundColor: g.color || '#10b981' }}
                            ></span>
                            <span
                              className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full text-white shadow-xs"
                              style={{ backgroundColor: g.color || '#10b981' }}
                            >
                              {g.tag === 'spc' ? 'spc (Sản phẩm chính)' : g.tag === 'spp' ? 'spp (Sản phẩm phụ)' : (g.tag || 'spc')}
                            </span>
                            <span className="font-mono bg-indigo-50 text-indigo-800 text-xs px-2 py-0.5 rounded-lg font-bold border border-indigo-200">
                              {g.range}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              ({(Array.isArray(g.fractionNumbers) ? g.fractionNumbers : Object.values(g.fractionNumbers || {})).length} ống)
                            </span>
                          </div>

                          {/* Quick Tag & Color Adjuster for existing group */}
                          <div className="flex items-center gap-2 mb-1.5">
                            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[10px] font-bold">
                              <button
                                type="button"
                                onClick={() => handleUpdateGroupTag(g.id, 'spc')}
                                className={`px-2 py-0.5 rounded-md transition-colors ${
                                  (g.tag || 'spc') === 'spc'
                                    ? 'bg-emerald-600 text-white shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                spc
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUpdateGroupTag(g.id, 'spp')}
                                className={`px-2 py-0.5 rounded-md transition-colors ${
                                  g.tag === 'spp'
                                    ? 'bg-amber-600 text-white shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                spp
                              </button>
                            </div>

                            {/* Color Swatches for existing group */}
                            <div className="flex items-center gap-1">
                              {FRACTION_COLOR_PALETTE.map((c) => (
                                <button
                                  key={c.hex}
                                  type="button"
                                  onClick={() => handleUpdateGroupColor(g.id, c.hex)}
                                  className={`w-4 h-4 rounded-full cursor-pointer transition-transform border border-white ${
                                    (g.color || '#10b981') === c.hex ? 'scale-125 ring-1 ring-slate-800' : 'opacity-70 hover:opacity-100'
                                  }`}
                                  style={{ backgroundColor: c.hex }}
                                  title={c.name}
                                />
                              ))}
                            </div>
                          </div>

                          {/* Editable Group Name */}
                          <input
                            type="text"
                            value={g.name}
                            onChange={(e) => handleUpdateGroupName(g.id, e.target.value)}
                            placeholder="Tên nhóm gộp..."
                            className="w-full font-bold text-slate-900 text-sm bg-transparent border-0 border-b border-transparent hover:border-slate-300 focus:border-indigo-500 focus:bg-slate-50 rounded px-1 py-0.5 focus:outline-none"
                            title="Bấm vào để đổi tên mẫu gộp này"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveGroup(g.id)}
                          className="text-slate-400 hover:text-rose-600 p-1.5 rounded-lg no-print"
                          title="Xóa nhóm này"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Pooled TLC Sub-section */}
                      <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-col">
                            <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                              <FlaskConical className="w-3.5 h-3.5 text-indigo-600" />
                              TLC Mẫu Gộp (3 Ảnh):
                            </span>
                            {(g.tlc?.timestamp || g.tlc?.updatedAt) && (
                              <span className="text-[10px] text-slate-500 font-medium flex items-center gap-1 mt-0.5">
                                <Calendar className="w-2.5 h-2.5 text-slate-400" />
                                <span>{formatTlcTimestamp(g.tlc.timestamp || g.tlc.updatedAt)}</span>
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 no-print">
                            {onQuickCreateSample && (
                              <button
                                type="button"
                                onClick={() =>
                                  onQuickCreateSample({
                                    originType: 'fraction_pool',
                                    groupId: g.id
                                  })
                                }
                                className="bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold px-2.5 py-1.5 rounded-xl flex items-center gap-1 shadow-2xs min-h-[38px] cursor-pointer"
                                title="Tạo mã mẫu & nhãn QR cho nhóm phân đoạn gộp này để gửi HPLC/NMR hoặc lưu kho"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                <span>+ Mẫu QR</span>
                              </button>
                            )}
                            {g.tlc && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleDownloadTlcImages(
                                    g.tlc.images,
                                    `TLC_MauGop_${g.name?.replace(/[^a-zA-Z0-9]/g, '_') || 'pool'}`,
                                    g.tlc.stainName
                                  )
                                }
                                className="bg-slate-200 hover:bg-indigo-100 text-indigo-700 p-1.5 rounded-xl flex items-center justify-center min-h-[36px] min-w-[36px] cursor-pointer transition-colors"
                                title="Tải tất cả ảnh TLC mẫu gộp này"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenPoolTlc(g)}
                              className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-3 py-1.5 rounded-xl flex items-center gap-1 shadow-sm min-h-[36px]"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              <span>{g.tlc ? 'Cập nhật TLC' : 'Chấm TLC mẫu gộp'}</span>
                            </button>
                          </div>
                        </div>

                        {g.tlc ? (
                          <div className="space-y-2">
                            {/* 3 tabs switcher for pooled tlc */}
                            <div className="bg-slate-900 p-1 rounded-xl flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setActiveTabPerPoolGroup({ ...activeTabPerPoolGroup, [g.id]: 'uv254' })}
                                className={`flex-1 py-1 px-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 min-h-[32px] ${
                                  currentGroupTab === 'uv254' ? 'bg-emerald-600 text-white' : 'text-slate-300'
                                }`}
                              >
                                <Sun className="w-3 h-3" />
                                <span>254</span>
                                {img254 && <span className="w-1.5 h-1.5 rounded-full bg-emerald-300"></span>}
                              </button>
                              <button
                                type="button"
                                onClick={() => setActiveTabPerPoolGroup({ ...activeTabPerPoolGroup, [g.id]: 'uv365' })}
                                className={`flex-1 py-1 px-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 min-h-[32px] ${
                                  currentGroupTab === 'uv365' ? 'bg-violet-600 text-white' : 'text-slate-300'
                                }`}
                              >
                                <Moon className="w-3 h-3" />
                                <span>365</span>
                                {img365 && <span className="w-1.5 h-1.5 rounded-full bg-violet-300"></span>}
                              </button>
                              <button
                                type="button"
                                onClick={() => setActiveTabPerPoolGroup({ ...activeTabPerPoolGroup, [g.id]: 'reagent' })}
                                className={`flex-1 py-1 px-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 min-h-[32px] truncate ${
                                  currentGroupTab === 'reagent' ? 'bg-amber-600 text-white' : 'text-slate-300'
                                }`}
                              >
                                <Droplet className="w-3 h-3" />
                                <span className="truncate">Thuốc</span>
                                {imgReagent && <span className="w-1.5 h-1.5 rounded-full bg-amber-300"></span>}
                              </button>
                            </div>

                            {/* Pooled TLC Photo preview */}
                            <div className="relative bg-slate-900 aspect-[16/9] rounded-xl overflow-hidden flex items-center justify-center">
                              {activePoolImg ? (
                                <img
                                  src={activePoolImg}
                                  alt="Pool TLC"
                                  className="w-full h-full object-contain cursor-pointer"
                                  onClick={() =>
                                    openLightbox(
                                      g.tlc.images,
                                      `TLC Mẫu Gộp: ${g.name}`,
                                      `Hệ: ${g.tlc.eluent || ''} • ${g.tlc.purityVerdict === 'pure' ? 'Tinh khiết' : g.tlc.purityVerdict}`,
                                      g.tlc.stainName
                                    )
                                  }
                                />
                              ) : (
                                <span className="text-[11px] text-slate-500">Chưa có ảnh cho vị trí này</span>
                              )}
                              {activePoolImg && (
                                <div className="absolute bottom-1 right-1 flex items-center gap-1 no-print">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDownloadTlcImages(
                                        g.tlc.images,
                                        `TLC_MauGop_${g.name?.replace(/[^a-zA-Z0-9]/g, '_') || 'pool'}`,
                                        g.tlc.stainName
                                      )
                                    }
                                    className="p-1.5 bg-slate-900/80 hover:bg-slate-900 text-white rounded-lg cursor-pointer transition-colors"
                                    title="Tải tất cả ảnh TLC mẫu gộp này"
                                  >
                                    <Download className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openLightbox(
                                        g.tlc.images,
                                        `TLC Mẫu Gộp: ${g.name}`,
                                        `Hệ: ${g.tlc.eluent || ''}`,
                                        g.tlc.stainName
                                      )
                                    }
                                    className="p-1.5 bg-slate-900/80 text-white rounded-lg no-print cursor-pointer"
                                    title="Phóng to ảnh"
                                  >
                                    <Maximize2 className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-semibold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                                {g.tlc.purityVerdict === 'pure'
                                  ? '✓ Tinh khiết (1 vết đơn)'
                                  : g.tlc.purityVerdict === 'trace_impurity'
                                  ? '⚠ Vết chính (có tạp vết mờ)'
                                  : '✗ Hỗn hợp chưa sạch'}
                              </span>
                              <span className="text-slate-500 font-mono">{g.tlc.eluent}</span>
                            </div>
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-400 italic">
                            Chưa có dữ liệu sắc ký TLC kiểm tra mẫu gộp này.
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="bg-white p-4 rounded-2xl border border-slate-200 text-center space-y-2">
              <FlaskConical className="w-7 h-7 text-teal-600 mx-auto opacity-70" />
              <p className="text-xs font-bold text-slate-800">
                Chưa có nhóm phân đoạn nào được gộp
              </p>
              <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                Chọn khoảng ống nghiệm ở bảng bên trên rồi bấm <span className="font-bold text-indigo-600">"+ Gộp nhóm"</span> hoặc bấm <span className="font-bold text-teal-600">"+ Gộp & Chấm TLC ngay"</span> để mở màn hình sắc ký mẫu gộp.
              </p>
            </div>
          )}
            </div>
          )}
        </div>

        {/* 4. EPPENDORF MULTI-TUBE ANALYTICAL BALANCE YIELD CALCULATOR */}
        <div className="bg-gradient-to-br from-emerald-50/60 to-slate-50 border border-emerald-200/80 p-4 sm:p-5 rounded-3xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200/60 pb-3">
            <div
              onClick={toggleEppendorfOpen}
              className="cursor-pointer select-none min-w-0 flex-1"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-emerald-950 flex items-center gap-2">
                  <Scale className="w-5 h-5 text-emerald-600 flex-shrink-0" />
                  <span>Cân Cắn Eppendorf Sau Cô Quay & Tính Hiệu Suất ({tubes.length} ống)</span>
                </h3>
                {!isEppendorfOpen && (headerSpcMass > 0 || headerYieldPct > 0) && (
                  <span className="bg-emerald-200/80 text-emerald-950 text-xs font-mono tabular-nums font-bold px-2.5 py-0.5 rounded-full">
                    {formatDecimal(headerSpcMass)} {massUnit} · {formatDecimal(headerYieldPct)}%
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Chỉ các ống đánh dấu <strong>spc (Sản phẩm chính)</strong> mới được cộng vào hiệu suất phản ứng; ống <strong>spp (Phụ/Tạp)</strong> được ghi riêng để tính tỉ lệ thu hồi cột
              </p>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              {isEppendorfOpen && (
                <button
                  type="button"
                  onClick={handleAddTube}
                  className="bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-xs font-bold px-3 py-2 rounded-xl flex items-center gap-1.5 shadow-sm min-h-[44px] cursor-pointer no-print"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ Thêm ống Eppendorf</span>
                </button>
              )}

              <CollapseToggleButton
                isOpen={isEppendorfOpen}
                onToggle={toggleEppendorfOpen}
                controlsId="panel-column-eppendorf"
                label="Cân Cắn Eppendorf Sau Cô Quay & Tính Hiệu Suất"
                variant="light"
              />
            </div>
          </div>

          {isEppendorfOpen && (
            <div id="panel-column-eppendorf" className="space-y-4">

          {/* List of Eppendorf Tubes */}
          <div className="space-y-2.5">
            {tubes.map((tube, index) => {
              const isSpp = tube.tag === 'spp';
              return (
                <div
                  key={tube.id || index}
                  className={`bg-white p-3 sm:p-3.5 rounded-2xl border shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                    isSpp ? 'border-amber-200/90' : 'border-emerald-100'
                  }`}
                >
                  {/* Tube Label & spc/spp Tag Selector */}
                  <div className="flex items-center gap-2 md:w-56 flex-shrink-0">
                    <span
                      className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${
                        isSpp ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                    ></span>
                    <input
                      type="text"
                      value={tube.label}
                      onChange={(e) => handleTubeLabelChange(tube.id, e.target.value)}
                      placeholder={`Ống ${index + 1}`}
                      className="font-bold text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 focus:bg-white focus:outline-none flex-1 min-w-0"
                      title="Nhấn để đổi tên ống"
                    />
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[10px] font-bold flex-shrink-0 no-print">
                      <button
                        type="button"
                        onClick={() => handleTubeTagChange(tube.id, 'spc')}
                        className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                          !isSpp
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                        title="Ống chứa Sản phẩm chính (tính vào % Hiệu suất)"
                      >
                        spc
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTubeTagChange(tube.id, 'spp')}
                        className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                          isSpp
                            ? 'bg-amber-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                        title="Ống chứa Sản phẩm phụ / Tạp (không cộng vào % Hiệu suất chính)"
                      >
                        spp
                      </button>
                    </div>
                  </div>

                  {/* 3 Mass inputs */}
                  <div className="grid grid-cols-3 gap-2 flex-1 items-end">
                    <div className="min-w-0">
                      <label className="text-[11px] font-semibold text-slate-600 block mb-0.5 whitespace-nowrap truncate">
                        m(vỏ) ({massUnit}):
                      </label>
                      <DecimalInput
                        type="text"
                        inputMode="decimal"
                        value={tube.tareMass ?? ''}
                        onChange={(e) => handleTubeChange(tube.id, 'tareMass', e.target.value)}
                        placeholder="1.0520"
                        className="w-full text-right font-mono font-bold text-xs sm:text-sm bg-slate-50 focus:bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-2 py-1.5 focus:outline-none min-h-[40px]"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="text-[11px] font-semibold text-slate-600 block mb-0.5 whitespace-nowrap truncate">
                        m(vỏ+cắn) ({massUnit}):
                      </label>
                      <DecimalInput
                        type="text"
                        inputMode="decimal"
                        value={tube.grossMass ?? ''}
                        onChange={(e) => handleTubeChange(tube.id, 'grossMass', e.target.value)}
                        placeholder="2.4962"
                        className="w-full text-right font-mono font-bold text-xs sm:text-sm bg-slate-50 focus:bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-2 py-1.5 focus:outline-none min-h-[40px]"
                      />
                    </div>

                    <div
                      className={`rounded-xl px-2 py-1.5 flex flex-col justify-center min-h-[40px] min-w-0 border ${
                        isSpp
                          ? 'bg-amber-50 border-amber-200'
                          : 'bg-emerald-50 border-emerald-200'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-bold uppercase leading-none whitespace-nowrap truncate ${
                          isSpp ? 'text-amber-800' : 'text-emerald-800'
                        }`}
                      >
                        {isSpp ? 'm(phụ/tạp):' : 'm(sản phẩm):'}
                      </span>
                      <span
                        className={`font-mono font-extrabold text-xs sm:text-sm text-right mt-1 truncate ${
                          isSpp ? 'text-amber-950' : 'text-emerald-950'
                        }`}
                      >
                        {formatDecimal(Number(tube.productMass || 0))} <span className="font-normal text-[10px]">{massUnit}</span>
                      </span>
                    </div>
                  </div>

                  {/* Quick Sample QR + Delete Tube buttons */}
                  <div className="flex items-center gap-1.5 self-end md:self-center no-print">
                    {onQuickCreateSample && (
                      <button
                        type="button"
                        onClick={() =>
                          onQuickCreateSample({
                            originType: 'purified',
                            eppendorfTubeId: tube.id
                          })
                        }
                        className="bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-200 text-xs font-bold px-2.5 py-1.5 rounded-xl flex items-center gap-1 min-h-[40px] cursor-pointer"
                        title="Tạo mã mẫu sản phẩm & nhãn QR cho ống Eppendorf này"
                      >
                        <QrCode className="w-3.5 h-3.5 text-teal-700" />
                        <span>+ Mẫu QR</span>
                      </button>
                    )}
                    {tubes.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveTube(tube.id)}
                        className="text-slate-400 hover:text-rose-500 p-2 rounded-lg cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
                        title="Xóa ống này"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Aggregate Yield & Summary Banner */}
          {(() => {
            const spcMass = eppendorfYield.productMass || 0;
            const sppMass =
              eppendorfYield.byproductMass ??
              tubes.filter((t) => t.tag === 'spp').reduce((sum, t) => sum + (t.productMass || 0), 0);
            const theoMass = eppendorfYield.theoreticalYield || 0;
            const isolatedYieldPct = eppendorfYield.yieldPercent || 0;
            const crudeMassNum = parseDecimal(crudeMass);
            const crudeYieldPct =
              theoMass > 0 && crudeMassNum > 0
                ? (crudeMassNum / theoMass) * 100
                : 0;
            const columnRecoveryPct =
              crudeMassNum > 0 && spcMass + sppMass > 0
                ? ((spcMass + sppMass) / crudeMassNum) * 100
                : 0;
            const displayedMW =
              rawTargetMW !== ''
                ? rawTargetMW
                : targetMW > 0
                ? String(targetMW)
                : eppendorfYield.targetMW && eppendorfYield.targetMW !== '0'
                ? eppendorfYield.targetMW
                : '';

            return (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pt-2">
                  {/* Card 1: Tổng sản phẩm thu được (SPC & SPP + Thu hồi cột) */}
                  <div className="bg-emerald-100/70 p-3.5 rounded-2xl border border-emerald-300 shadow-sm flex flex-col justify-between space-y-1.5">
                    <div className="text-xs font-bold text-emerald-950 uppercase tracking-wide flex items-center justify-between">
                      <span>Tổng m(sản phẩm chính - spc):</span>
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-emerald-900 text-right">
                      {formatDecimal(spcMass)}{' '}
                      <span className="text-sm font-normal text-emerald-700">{massUnit}</span>
                    </div>
                    <div className="text-[11px] text-emerald-900 font-medium space-y-0.5 pt-1 border-t border-emerald-200/80">
                      {sppMass > 0 ? (
                        <div className="flex items-center justify-between text-amber-900">
                          <span>Tổng m(phụ/tạp - spp):</span>
                          <strong className="font-mono">{formatDecimal(sppMass)} {massUnit}</strong>
                        </div>
                      ) : (
                        <div>= Tổng khối lượng các ống spc</div>
                      )}
                      {columnRecoveryPct > 0 && (
                        <div className="flex items-center justify-between text-teal-900">
                          <span>Thu hồi qua cột:</span>
                          <strong className="font-mono">{formatDecimal(columnRecoveryPct)}% cắn thô</strong>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card 2: % Hiệu suất phản ứng (Tinh chế vs Thô + Editable M sản phẩm) */}
                  <div className="bg-gradient-to-br from-indigo-900 to-slate-900 text-white p-3.5 rounded-2xl shadow-md flex flex-col justify-between space-y-1.5">
                    <div className="text-xs font-semibold text-indigo-200 flex items-center justify-between">
                      <span>% Hiệu suất tinh chế (spc):</span>
                      <Award className="w-4 h-4 text-amber-400" />
                    </div>
                    <div
                      className={`font-mono text-3xl font-extrabold text-right ${
                        isolatedYieldPct > 100 ? 'text-rose-400' : 'text-amber-400'
                      }`}
                    >
                      {`${formatDecimal(isolatedYieldPct)}%`}
                    </div>
                    <div className="text-[11px] text-slate-300 font-mono space-y-1 pt-1 border-t border-slate-700/80">
                      <div className="flex items-center justify-between">
                        <span>Lý thuyết (100%):</span>
                        <strong className="text-white">{formatDecimal(theoMass)} {massUnit}</strong>
                      </div>
                      {crudeYieldPct > 0 && (
                        <div className="flex items-center justify-between text-amber-200">
                          <span>Hiệu suất cắn thô:</span>
                          <strong>{formatDecimal(crudeYieldPct)}%</strong>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 pt-0.5 no-print">
                        <span className="text-indigo-200 font-sans">M sản phẩm (g/mol):</span>
                        <DecimalInput
                          type="text"
                          inputMode="decimal"
                          value={displayedMW}
                          onChange={(e) => {
                            const cleaned = e.target.value.replace(/[^0-9.,]/g, '');
                            onTargetMWChange?.(cleaned);
                            const mwNum = parseDecimal(cleaned);
                            if (!onTargetMWChange) recalculateYield(tubes, { ...eppendorfYield, targetMW: cleaned }, mwNum);
                          }}
                          placeholder="Nhập M..."
                          className="w-24 bg-slate-800 border border-indigo-400/50 focus:border-amber-400 rounded-lg px-2 py-0.5 text-right font-mono font-bold text-xs text-amber-300 focus:outline-none"
                          title="Chỉnh sửa phân tử lượng M của sản phẩm mục tiêu ngay tại đây"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Card 3: Purity & Constants */}
                  <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm space-y-2">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-600 block mb-0.5">
                        Độ tinh khiết HPLC (area%):
                      </label>
                      {(() => {
                        const hplcCheck = validateHplcAreaValue(eppendorfYield.purityHplc, {
                          isConfirmed: Boolean(eppendorfYield.hplcConfirmed)
                        });
                        const displayedHplc =
                          hplcCheck.state === 'unconfirmed_zero'
                            ? ''
                            : eppendorfYield.purityHplc ?? '';
                        return (
                          <>
                            <DecimalInput
                              type="text"
                              inputMode="decimal"
                              value={displayedHplc}
                              onChange={(e) => {
                                const rawVal = e.target.value;
                                onChange({
                                  ...columnData,
                                  eppendorfYield: {
                                    ...eppendorfYield,
                                    purityHplc: rawVal,
                                    hplcConfirmed: rawVal.trim() !== ''
                                  }
                                });
                              }}
                              placeholder="0 – 100 (VD: 98,50)"
                              className={`w-full bg-slate-50 border rounded-xl px-2.5 py-1 text-xs font-mono font-bold focus:outline-none min-h-[36px] ${
                                hplcCheck.error
                                  ? 'border-rose-400 text-rose-800'
                                  : 'border-slate-300 text-indigo-700'
                              }`}
                            />
                            {hplcCheck.error && (
                              <p role="alert" className="text-[11px] text-rose-700 font-semibold mt-1">
                                {hplcCheck.error}
                              </p>
                            )}
                          </>
                        );
                      })()}
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-600 block mb-0.5">
                        Điểm nóng chảy (Tnc °C):
                      </label>
                      <input
                        type="text"
                        value={eppendorfYield.meltingPoint || ''}
                        onChange={(e) => handleEppendorfParamChange('meltingPoint', e.target.value)}
                        placeholder="VD: 185 - 187°C"
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1 text-xs font-mono focus:outline-none min-h-[36px]"
                      />
                    </div>
                  </div>
                </div>

                {/* Intelligent Lab Warning when Yield > 100% */}
                {isolatedYieldPct > 100 && (
                  <div className="bg-rose-50 border border-rose-300 text-rose-900 rounded-2xl p-3.5 text-xs flex items-start gap-2.5 shadow-xs">
                    <span className="text-base leading-none text-rose-600 font-bold flex-shrink-0 mt-0.5">⚠</span>
                    <div className="space-y-1">
                      <div className="font-bold text-rose-800">
                        Cảnh báo Hóa Dược: Hiệu suất tinh chế ({formatDecimal(isolatedYieldPct)}%) vượt quá 100% lý thuyết ({formatDecimal(theoMass)} {massUnit})!
                      </div>
                      <p className="text-rose-700 leading-relaxed">
                        Vui lòng kiểm tra: <strong>(1)</strong> Cắn sản phẩm còn ngậm dung môi giải ly chưa cô quay / sấy chân không đến khối lượng không đổi; <strong>(2)</strong> Có ống Eppendorf chứa sản phẩm phụ/tạp chất đang để nhầm nhãn <strong>spc</strong> thay vì <strong>spp</strong>; hoặc <strong>(3)</strong> Kiểm tra lại Chất giới hạn và <strong>M sản phẩm (g/mol)</strong>.
                      </p>
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          {/* Cảm quan */}
          <div className="bg-white p-3 rounded-2xl border border-slate-200">
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              Cảm quan sản phẩm tinh khiết:
            </label>
            <input
              type="text"
              value={eppendorfYield.productAppearance || ''}
              onChange={(e) => handleEppendorfParamChange('productAppearance', e.target.value)}
              placeholder="VD: Tinh thể hình kim màu trắng ngà..."
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none min-h-[40px]"
            />
          </div>
            </div>
          )}
        </div>
      </div>
      )}

      {/* MODAL 1: ADD / EDIT FRACTION TLC PLATE */}
      {fracTlcModalOpen && (
        <div className="fixed inset-0 z-[100] modal-safe-top flex flex-col sm:items-center sm:justify-center">
          {/* Separate backdrop so backdrop-filter does not offset iOS WebKit input caret */}
          <div
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm"
            onClick={handleCloseFracTlcModal}
          />
          <div className="relative z-10 bg-white w-full flex-1 sm:flex-initial sm:h-auto sm:max-h-[92vh] sm:max-w-2xl rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
            {/* Modal Header with Mandatory Reaction Code Ribbon */}
            <div className="p-3.5 px-4 bg-slate-900 text-white border-b border-slate-800 flex items-center justify-between flex-shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 bg-indigo-600 text-white rounded-xl flex-shrink-0">
                  <Camera className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  {experimentCode && (
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="font-mono tabular-nums text-xs font-extrabold bg-teal-400 text-teal-950 px-2 py-0.5 rounded-md flex-shrink-0">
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
                    {editingFracTlcId ? `Chỉnh Sửa ${fracPlateName || 'Bản Sắc Ký'}` : `Chấm Bản Sắc Ký Mới #${(Array.isArray(fractionTlcPlates) ? fractionTlcPlates : Object.values(fractionTlcPlates || {})).length + 1}`}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseFracTlcModal}
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white px-3 py-2 rounded-xl min-h-[44px] flex items-center gap-1 font-bold text-xs cursor-pointer flex-shrink-0"
                title="Đóng (Esc)"
              >
                <span>Đóng</span>
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Batch Toast notification if keeping modal open for next plate */}
            {fracBatchToast && (
              <div className="bg-emerald-600 text-white text-xs font-bold px-4 py-2.5 flex items-center justify-between shadow-inner">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span>{fracBatchToast}</span>
                </div>
                <span className="text-[10px] bg-emerald-700 px-2 py-0.5 rounded font-mono font-bold">Đang mở</span>
              </div>
            )}

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-3.5 sm:p-4 space-y-3 touch-pan-y">
              {/* Plate Name & Batch Badge */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-indigo-50/80 border border-indigo-200 p-2.5 rounded-2xl">
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <span className="text-xs font-bold text-indigo-900 whitespace-nowrap flex items-center gap-1">
                    <Tag className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Tên bản:</span>
                  </span>
                  <input
                    type="text"
                    value={fracPlateName}
                    onChange={(e) => setFracPlateName(e.target.value)}
                    placeholder="VD: Bản #1 (Ống F1-F8)..."
                    className="flex-1 h-8 bg-white border border-indigo-200 rounded-xl px-2.5 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <span className="text-[11px] text-indigo-700 font-semibold px-2 py-0.5 bg-white/80 rounded-lg border border-indigo-100 self-start sm:self-center">
                  Bản {(Array.isArray(fractionTlcPlates) ? fractionTlcPlates : Object.values(fractionTlcPlates || {})).length + (editingFracTlcId ? 0 : 1)} trong đợt sắc ký
                </span>
              </div>
              {/* Compact 3-Column Top Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-slate-50 p-3 rounded-2xl border border-slate-200">
                {/* Col 1: Spotted Tubes */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Ống đã chấm:
                  </label>
                  <input
                    type="text"
                    value={fracSpottedInput}
                    onChange={(e) => setFracSpottedInput(e.target.value)}
                    placeholder="VD: F1, F3, F5..."
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="off"
                    className="w-full h-10 bg-white border border-slate-300 focus:border-indigo-500 rounded-xl px-2.5 text-xs leading-normal font-mono font-bold text-slate-900 focus:outline-none"
                  />
                  {/* Single-row horizontal scrollable quick chips */}
                  <div className="flex items-center gap-1 overflow-x-auto pt-1.5 pb-0.5 no-scrollbar">
                    {fractions.map((f) => {
                      const isSelected = fracSpottedInput
                        .split(/[,;\s]+/)
                        .map((s) => s.trim().toUpperCase())
                        .some((token) => token === `F${f.number}` || token === String(f.number));
                      return (
                        <button
                          key={f.number}
                          type="button"
                          onClick={() => toggleSpottedTube(f.number)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold flex-shrink-0 transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-indigo-600 text-white'
                              : 'bg-white hover:bg-slate-200 text-slate-700 border border-slate-300'
                          }`}
                        >
                          F{f.number}{f.discarded ? " (bỏ)" : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Col 2: Eluent */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Hệ dung môi:
                  </label>
                  <input
                    type="text"
                    value={fracEluent}
                    onChange={(e) => setFracEluent(e.target.value)}
                    placeholder="Hexan:EtOAc (4:1)"
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="off"
                    className="w-full h-10 bg-white border border-slate-300 focus:border-indigo-500 rounded-xl px-2.5 text-xs leading-normal font-mono text-slate-900 focus:outline-none"
                  />
                  {/* Quick eluent pills */}
                  <div className="flex items-center gap-1 overflow-x-auto pt-1.5 pb-0.5 no-scrollbar">
                    {['Hexan:EtOAc (4:1)', 'Hexan:EtOAc (3:1)', 'Hexan:EtOAc (2:1)', 'DCM:MeOH (95:5)'].map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setFracEluent(p)}
                        className="text-[10px] bg-white hover:bg-slate-200 text-slate-600 border border-slate-200 px-1.5 py-0.5 rounded flex-shrink-0 cursor-pointer"
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Col 3: Stain */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Thuốc thử hiện màu:
                  </label>
                  <select
                    value={fracStain}
                    onChange={(e) => setFracStain(e.target.value)}
                    className="w-full h-10 bg-white border border-slate-300 focus:border-indigo-500 rounded-xl px-2 text-xs leading-normal text-slate-900 focus:outline-none"
                  >
                    {COMMON_STAINS.map((stain) => (
                      <option key={stain} value={stain}>
                        {stain}
                      </option>
                    ))}
                  </select>
                  {fracStain === 'Khác (Tự nhập)' && (
                    <input
                      type="text"
                      value={customFracStain}
                      onChange={(e) => setCustomFracStain(e.target.value)}
                      placeholder="Tên thuốc thử..."
                      spellCheck={false}
                      autoCorrect="off"
                      className="w-full h-9 mt-1 bg-white border border-slate-300 rounded-xl px-2 text-xs leading-normal focus:outline-none"
                    />
                  )}
                </div>
              </div>

              {/* Capture Date & Time */}
              <div className="bg-slate-50 p-2.5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" />
                  <span className="text-xs font-bold text-slate-700">
                    Giờ & Ngày chụp sắc ký:
                  </span>
                  {editingFracTlcId && !fracTimestampModified && (
                    <span className="text-[10px] font-bold bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-md">
                      Giữ giờ gốc
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="datetime-local"
                    onInput={(e) => {
                      setFracCaptureDatetime(e.currentTarget.value);
                      setFracTimestampModified(true);
                    }}
                    value={fracCaptureDatetime}
                    onChange={(e) => {
                      setFracCaptureDatetime(e.target.value);
                      setFracTimestampModified(true);
                    }}
                    className="flex-1 sm:w-auto h-9 bg-white border border-slate-300 rounded-xl px-2.5 text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setFracCaptureDatetime(toLocalDatetimeInput(new Date().toISOString()));
                      setFracTimestampModified(true);
                    }}
                    className="h-9 px-2.5 bg-white hover:bg-amber-50 text-amber-700 border border-slate-300 rounded-xl text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer"
                    title="Lấy giờ hiện tại"
                  >
                    Hiện tại
                  </button>
                </div>
              </div>

              {/* 3 Photo Slots Switcher */}
              <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-2xl">
                <button
                  type="button"
                  onClick={() => setFracSlot('uv254')}
                  className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[38px] cursor-pointer ${
                    fracSlot === 'uv254' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  <span>1. UV 254</span>
                  {fracPhoto254.preview && <span className="w-2 h-2 rounded-full bg-emerald-300"></span>}
                </button>

                <button
                  type="button"
                  onClick={() => setFracSlot('uv365')}
                  className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[38px] cursor-pointer ${
                    fracSlot === 'uv365' ? 'bg-violet-600 text-white shadow-sm' : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                  <span>2. UV 365</span>
                  {fracPhoto365.preview && <span className="w-2 h-2 rounded-full bg-violet-300"></span>}
                </button>

                <button
                  type="button"
                  onClick={() => setFracSlot('reagent')}
                  className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[38px] truncate cursor-pointer ${
                    fracSlot === 'reagent' ? 'bg-amber-600 text-white shadow-sm' : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <Droplet className="w-3.5 h-3.5 flex-shrink-0" />
                  <span className="truncate">3. Thuốc Thử</span>
                  {fracPhotoReagent.preview && <span className="w-2 h-2 rounded-full bg-amber-300 flex-shrink-0"></span>}
                </button>
              </div>

              {/* Photo Viewer & Immediate Camera/Upload Controls */}
              <div className="bg-slate-900 rounded-2xl p-3 text-white border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold flex items-center gap-1.5">
                    {fracSlot === 'uv254' && <Sun className="w-3.5 h-3.5 text-emerald-400" />}
                    {fracSlot === 'uv365' && <Moon className="w-3.5 h-3.5 text-violet-400" />}
                    {fracSlot === 'reagent' && <Droplet className="w-3.5 h-3.5 text-amber-400" />}
                    <span>
                      {fracSlot === 'uv254' ? 'Đèn UV 254 nm' : fracSlot === 'uv365' ? 'Đèn UV 365 nm' : 'Thuốc thử hiện màu'}
                    </span>
                  </span>

                  {/* Clear Button */}
                  {((fracSlot === 'uv254' && fracPhoto254.preview) ||
                    (fracSlot === 'uv365' && fracPhoto365.preview) ||
                    (fracSlot === 'reagent' && fracPhotoReagent.preview)) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (fracSlot === 'uv254') setFracPhoto254({ preview: null, file: null });
                        if (fracSlot === 'uv365') setFracPhoto365({ preview: null, file: null });
                        if (fracSlot === 'reagent') setFracPhotoReagent({ preview: null, file: null });
                      }}
                      className="text-[11px] text-rose-400 hover:text-rose-300 font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Xóa ảnh
                    </button>
                  )}
                </div>

                <div className="relative aspect-[16/9] sm:aspect-[2/1] max-h-[200px] bg-black/80 rounded-xl overflow-hidden border border-slate-800 flex items-center justify-center">
                  {fracPhotoLoadingSlot === fracSlot ? (
                    <div className="text-center p-3 text-indigo-300">
                      <Camera className="w-8 h-8 mx-auto mb-1 animate-pulse text-indigo-400" />
                      <p className="text-xs font-bold">Đang xử lý ảnh...</p>
                    </div>
                  ) : (
                    <>
                      {fracSlot === 'uv254' && fracPhoto254.preview && (
                        <img src={fracPhoto254.preview} alt="UV 254" className="w-full h-full object-contain" />
                      )}
                      {fracSlot === 'uv365' && fracPhoto365.preview && (
                        <img src={fracPhoto365.preview} alt="UV 365" className="w-full h-full object-contain" />
                      )}
                      {fracSlot === 'reagent' && fracPhotoReagent.preview && (
                        <img src={fracPhotoReagent.preview} alt="Thuốc thử" className="w-full h-full object-contain" />
                      )}

                      {!((fracSlot === 'uv254' && fracPhoto254.preview) ||
                        (fracSlot === 'uv365' && fracPhoto365.preview) ||
                        (fracSlot === 'reagent' && fracPhotoReagent.preview)) && (
                        <div className="text-center p-3 text-slate-400">
                          <Camera className="w-8 h-8 mx-auto mb-1 opacity-50 text-indigo-400" />
                          <p className="text-xs font-medium">Chưa có ảnh ở vị trí này</p>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Camera and Upload Buttons - VISIBLE WITHOUT SCROLL */}
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <label
                    htmlFor={`frac-cam-input-${fracModalSessionKey}-${fracSlot}`}
                    className="bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-bold py-2.5 px-3 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-md select-none touch-manipulation min-h-[44px]"
                  >
                    <Camera className="w-4 h-4 flex-shrink-0 pointer-events-none" />
                    <span className="pointer-events-none">Mở Camera</span>
                    <input
                      id={`frac-cam-input-${fracModalSessionKey}-${fracSlot}`}
                      key={`frac-cam-${fracModalSessionKey}-${fracSlot}`}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => handlePhotoSelect(e, 'frac', fracSlot)}
                      className="sr-only"
                    />
                  </label>

                  <label
                    htmlFor={`frac-gal-input-${fracModalSessionKey}-${fracSlot}`}
                    className="bg-slate-800 hover:bg-slate-700 active:bg-slate-900 text-slate-200 font-bold py-2.5 px-3 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm select-none touch-manipulation min-h-[44px] border border-slate-700"
                    title="Có thể chọn 1 ảnh hoặc chọn cùng lúc 2-3 ảnh cho các bước sóng"
                  >
                    <Upload className="w-4 h-4 flex-shrink-0 pointer-events-none" />
                    <span className="pointer-events-none">Chọn Từ Máy (Có thể chọn nhiều ảnh)</span>
                    <input
                      id={`frac-gal-input-${fracModalSessionKey}-${fracSlot}`}
                      key={`frac-gal-${fracModalSessionKey}-${fracSlot}`}
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={(e) => handlePhotoSelect(e, 'frac', fracSlot)}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

              {/* Compact Observation Notes */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Ghi chú:
                </label>
                <input
                  type="text"
                  value={fracNotes}
                  onChange={(e) => setFracNotes(e.target.value)}
                  placeholder="VD: F8-F12 vết sạch, F14 xuất hiện tạp..."
                  spellCheck={false}
                  autoCorrect="off"
                  className="w-full h-10 bg-slate-50 border border-slate-300 rounded-xl px-3 text-xs leading-normal focus:outline-none"
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-3 px-4 pb-safe border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-white flex-shrink-0">
              <button
                type="button"
                onClick={handleCloseFracTlcModal}
                className="px-3.5 py-2 rounded-xl text-xs sm:text-sm text-slate-600 hover:bg-slate-100 font-semibold min-h-[40px] cursor-pointer"
              >
                Hủy (Esc)
              </button>

              <div className="flex items-center gap-2">
                {!editingFracTlcId && (
                  <button
                    type="button"
                    onClick={() => handleSaveFracTlc(true)}
                    disabled={fracUploading || Boolean(fracPhotoLoadingSlot)}
                    className="px-4 py-2 rounded-xl text-xs sm:text-sm bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white font-bold shadow-md min-h-[40px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Lưu bản hiện tại và tiếp tục chụp bản sắc ký tiếp theo mà không cần đóng modal"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Lưu & Chấm Bản Tiếp</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleSaveFracTlc(false)}
                  disabled={fracUploading || Boolean(fracPhotoLoadingSlot)}
                  className="px-5 py-2 rounded-xl text-xs sm:text-sm bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-bold shadow-md min-h-[40px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {fracPhotoLoadingSlot
                      ? 'Đang nạp ảnh...'
                      : fracUploading
                        ? 'Đang lưu...'
                        : editingFracTlcId
                          ? 'Cập Nhật (Enter)'
                          : 'Lưu & Đóng (Enter)'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: POOLED SAMPLE TLC MODAL (3 PHOTOS + VERDICT) */}
      {poolTlcModalOpen && activeGroup && (
        <div className="fixed inset-0 z-[100] modal-safe-top flex flex-col sm:items-center sm:justify-center">
          {/* Separate backdrop so backdrop-filter does not offset iOS WebKit input caret */}
          <div
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm"
            onClick={handleClosePoolTlcModal}
          />
          <div className="relative z-10 bg-white w-full flex-1 sm:flex-initial sm:h-auto sm:max-h-[90vh] sm:max-w-xl rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
            {/* Modal Header with Mandatory Reaction Code Ribbon */}
            <div className="p-4 bg-slate-900 text-white border-b border-slate-800 flex items-center justify-between flex-shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 bg-emerald-600 text-white rounded-xl flex-shrink-0">
                  <FlaskConical className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  {experimentCode && (
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="font-mono tabular-nums text-xs font-extrabold bg-teal-400 text-teal-950 px-2 py-0.5 rounded-md flex-shrink-0">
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
                    Sắc Ký TLC Mẫu Gộp: {activeGroup.name || activeGroup.range || 'Mẫu gộp'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClosePoolTlcModal}
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white px-3 py-2 rounded-xl min-h-[44px] flex items-center gap-1 font-bold text-xs cursor-pointer flex-shrink-0"
                title="Đóng (Esc)"
              >
                <span>Đóng</span>
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4 touch-pan-y">
              {/* Purity Verdict Selector */}
              <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-2xl space-y-2">
                <label className="text-xs font-bold text-emerald-950 block">
                  Đánh giá độ sạch mẫu gộp:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'pure', label: 'Tinh khiết (1 vết)' },
                    { id: 'trace_impurity', label: 'Tạp vết mờ' },
                    { id: 'mixed', label: 'Chưa sạch (Cần cột lại)' }
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setPoolPurity(item.id)}
                      className={`py-2 px-2 rounded-xl text-xs font-bold border transition-all text-center min-h-[40px] ${
                        poolPurity === item.id
                          ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Eluent and Stain */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Hệ dung môi:
                  </label>
                  <input
                    type="text"
                    value={poolEluent}
                    onChange={(e) => setPoolEluent(e.target.value)}
                    placeholder="Hexan : EtOAc (3 : 1)"
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="off"
                    className="w-full h-11 bg-slate-50 border border-slate-300 rounded-xl px-3 text-xs leading-normal font-mono focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Thuốc thử hiện màu:
                  </label>
                  <select
                    value={poolStain}
                    onChange={(e) => setPoolStain(e.target.value)}
                    className="w-full h-11 bg-slate-50 border border-slate-300 rounded-xl px-3 text-xs leading-normal focus:outline-none"
                  >
                    {COMMON_STAINS.map((stain) => (
                      <option key={stain} value={stain}>
                        {stain}
                      </option>
                    ))}
                  </select>
                  {poolStain === 'Khác (Tự nhập)' && (
                    <input
                      type="text"
                      value={customPoolStain}
                      onChange={(e) => setCustomPoolStain(e.target.value)}
                      placeholder="Nhập tên thuốc thử..."
                      className="mt-2 w-full h-10 bg-slate-50 border border-slate-300 rounded-xl px-3 text-xs leading-normal focus:outline-none"
                    />
                  )}
                </div>
              </div>

              {/* Capture Date & Time */}
              <div className="bg-slate-50 p-2.5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-indigo-600 flex-shrink-0" />
                  <span className="text-xs font-bold text-slate-700">
                    Giờ & Ngày chụp sắc ký:
                  </span>
                  {poolOriginalTimestamp && !poolTimestampModified && (
                    <span className="text-[10px] font-bold bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded-md">
                      Giữ giờ gốc
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="datetime-local"
                    onInput={(e) => {
                      setPoolCaptureDatetime(e.currentTarget.value);
                      setPoolTimestampModified(true);
                    }}
                    value={poolCaptureDatetime}
                    onChange={(e) => {
                      setPoolCaptureDatetime(e.target.value);
                      setPoolTimestampModified(true);
                    }}
                    className="flex-1 sm:w-auto h-9 bg-white border border-slate-300 rounded-xl px-2.5 text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setPoolCaptureDatetime(toLocalDatetimeInput(new Date().toISOString()));
                      setPoolTimestampModified(true);
                    }}
                    className="h-9 px-2.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-300 rounded-xl text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer"
                    title="Lấy giờ hiện tại"
                  >
                    Hiện tại
                  </button>
                </div>
              </div>

              {/* 3 Photos Slot Switcher */}
              <div className="space-y-3">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                  3 Ảnh TLC Mẫu Gộp:
                </span>

                <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1.5 rounded-2xl">
                  <button
                    type="button"
                    onClick={() => setPoolTlcSlot('uv254')}
                    className={`py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] ${
                      poolTlcSlot === 'uv254' ? 'bg-emerald-600 text-white shadow-md' : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    <span>UV 254</span>
                    {poolPhoto254.preview && <span className="w-2 h-2 rounded-full bg-emerald-300"></span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setPoolTlcSlot('uv365')}
                    className={`py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] ${
                      poolTlcSlot === 'uv365' ? 'bg-violet-600 text-white shadow-md' : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" />
                    <span>UV 365</span>
                    {poolPhoto365.preview && <span className="w-2 h-2 rounded-full bg-violet-300"></span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setPoolTlcSlot('reagent')}
                    className={`py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] truncate ${
                      poolTlcSlot === 'reagent' ? 'bg-amber-600 text-white shadow-md' : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <Droplet className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">Thuốc thử</span>
                    {poolPhotoReagent.preview && <span className="w-2 h-2 rounded-full bg-amber-300 flex-shrink-0"></span>}
                  </button>
                </div>

                {/* Active Photo Slot interactive preview */}
                <div className="bg-slate-900 rounded-3xl p-4 text-white border border-slate-800 space-y-3">
                  <div className="relative aspect-[4/3] bg-black/80 rounded-2xl overflow-hidden border border-slate-800 flex items-center justify-center">
                    {poolPhotoLoadingSlot === poolTlcSlot ? (
                      <div className="text-center p-6 text-emerald-300">
                        <Camera className="w-10 h-10 mx-auto mb-2 animate-pulse text-emerald-400" />
                        <p className="text-xs font-bold">Đang xử lý ảnh...</p>
                      </div>
                    ) : (
                      <>
                        {poolTlcSlot === 'uv254' && poolPhoto254.preview && (
                          <img src={poolPhoto254.preview} alt="UV 254" className="w-full h-full object-contain" />
                        )}
                        {poolTlcSlot === 'uv365' && poolPhoto365.preview && (
                          <img src={poolPhoto365.preview} alt="UV 365" className="w-full h-full object-contain" />
                        )}
                        {poolTlcSlot === 'reagent' && poolPhotoReagent.preview && (
                          <img src={poolPhotoReagent.preview} alt="Thuốc thử" className="w-full h-full object-contain" />
                        )}

                        {!((poolTlcSlot === 'uv254' && poolPhoto254.preview) ||
                          (poolTlcSlot === 'uv365' && poolPhoto365.preview) ||
                          (poolTlcSlot === 'reagent' && poolPhotoReagent.preview)) && (
                          <div className="text-center p-6 text-slate-400">
                            <Camera className="w-10 h-10 mx-auto mb-2 opacity-50 text-emerald-400" />
                            <p className="text-xs font-medium">Chưa có ảnh ở vị trí này</p>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Buttons */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <label className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 px-3 rounded-2xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-md select-none touch-manipulation min-h-[48px]">
                      <Camera className="w-4 h-4 flex-shrink-0" />
                      <span>Mở Camera Chụp</span>
                      <input
                        key={`pool-cam-${poolModalSessionKey}-${poolTlcSlot}`}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={(e) => handlePhotoSelect(e, 'pool', poolTlcSlot)}
                        className="sr-only"
                      />
                    </label>

                    <label className="bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold py-3 px-3 rounded-2xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm select-none touch-manipulation min-h-[48px] border border-slate-700">
                      <Upload className="w-4 h-4 flex-shrink-0" />
                      <span>Chọn Từ Thư Viện</span>
                      <input
                        key={`pool-gal-${poolModalSessionKey}-${poolTlcSlot}`}
                        type="file"
                        accept="image/*"
                        onChange={(e) => handlePhotoSelect(e, 'pool', poolTlcSlot)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Ghi chú độ sạch & đối chiếu chất tham gia:
                </label>
                <textarea
                  rows="2"
                  value={poolNotes}
                  onChange={(e) => setPoolNotes(e.target.value)}
                  placeholder="VD: Chấm đối chứng với chất tham gia 1: đã chuyển hóa hết, 1 vết sản phẩm duy nhất Rf = 0.42..."
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-xs sm:text-sm focus:outline-none min-h-[44px]"
                ></textarea>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 pb-safe border-t border-slate-100 flex items-center justify-end gap-2 bg-white flex-shrink-0">
              <button
                type="button"
                onClick={handleClosePoolTlcModal}
                className="px-4 py-2.5 rounded-2xl text-xs sm:text-sm text-slate-600 hover:bg-slate-100 font-semibold min-h-[44px] cursor-pointer"
              >
                Hủy (Esc)
              </button>
              <button
                type="button"
                onClick={handleSavePoolTlc}
                disabled={poolUploading || Boolean(poolPhotoLoadingSlot)}
                className="px-6 py-2.5 rounded-2xl text-xs sm:text-sm bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md min-h-[44px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {poolPhotoLoadingSlot
                  ? 'Đang nạp ảnh...'
                  : poolUploading
                    ? 'Đang lưu...'
                    : 'Lưu Sắc Ký Mẫu Gộp (Enter)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3-WAVELENGTH LIGHTBOX MODAL */}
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
                <span className="truncate">{lightboxData.title}</span>
                {lightboxData.subtitle && (
                  <span className="text-xs text-slate-400 font-mono truncate hidden sm:inline">({lightboxData.subtitle})</span>
                )}
              </h4>
            </div>

            <button
              type="button"
              onClick={() => setLightboxData(null)}
              className="bg-rose-600 hover:bg-rose-500 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-lg min-h-[42px] flex-shrink-0"
              title="Đóng (Esc)"
            >
              <span>Đóng</span>
              <X className="w-5 h-5" />
            </button>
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
                <Camera className="w-16 h-16 mx-auto mb-2 opacity-30 text-indigo-400" />
                <p className="text-sm">Chưa có ảnh ở chế độ {lightboxData.activeType}</p>
              </div>
            )}
          </div>

          {/* Lightbox 3-Tab Bottom Selector + Thumb-Zone Close Button */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-slate-900/95 backdrop-blur-md p-2 rounded-2xl border border-slate-700 flex items-center gap-1.5 shadow-2xl mb-2"
          >
            <button
              type="button"
              onClick={() => setLightboxData({ ...lightboxData, activeType: 'uv254' })}
              className={`flex-1 py-2.5 px-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] ${
                lightboxData.activeType === 'uv254' ? 'bg-emerald-600 text-white shadow-md' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Sun className="w-3.5 h-3.5 flex-shrink-0" />
              <span>UV 254</span>
            </button>

            <button
              type="button"
              onClick={() => setLightboxData({ ...lightboxData, activeType: 'uv365' })}
              className={`flex-1 py-2.5 px-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 min-h-[42px] ${
                lightboxData.activeType === 'uv365' ? 'bg-violet-600 text-white shadow-md' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Moon className="w-3.5 h-3.5 flex-shrink-0" />
              <span>UV 365</span>
            </button>

            <button
              type="button"
              onClick={() => setLightboxData({ ...lightboxData, activeType: 'reagent' })}
              className={`flex-1 py-2.5 px-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 truncate min-h-[42px] ${
                lightboxData.activeType === 'reagent' ? 'bg-amber-600 text-white shadow-md' : 'text-slate-300 hover:bg-slate-800'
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
