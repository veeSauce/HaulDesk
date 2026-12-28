export type EquipmentClassCode = "V" | "F" | "R" | "S" | "N" | "C" | "D" | "K" | "B" | "Z" | "O" | "T" | "SB";
export type EquipmentMode = "all" | "only";

export type EquipmentClass = {
  code: EquipmentClassCode;
  label: string;
  maxWeightLbs: number;
  subtypes: string;
};

export const EQUIPMENT_CLASSES: EquipmentClass[] = [
  { code: "V", label: "Standard Vans", maxWeightLbs: 45000, subtypes: "Van, van air-ride, lift-gate, vented, blanket wrap, van or reefer, and other standard dry-van types." },
  { code: "F", label: "Flatbeds", maxWeightLbs: 48000, subtypes: "Flatbed, air-ride, double, maxi, overdimension, chains, sides, tarps, and van or flatbed." },
  { code: "R", label: "Reefers", maxWeightLbs: 44000, subtypes: "Reefer, air-ride, double, intermodal, logistics, pallet exchange, and van or reefer." },
  { code: "S", label: "Specialized Vans", maxWeightLbs: 44000, subtypes: "Moving van, hotshot van, insulated, open-top, roller bed, curtains, vented, and team vans." },
  { code: "SB", label: "Box Trucks", maxWeightLbs: 10000, subtypes: "Straight box truck and 26 ft non-CDL box truck." },
  { code: "N", label: "Conestoga", maxWeightLbs: 45000, subtypes: "Conestoga, flatbed Conestoga, and stepdeck Conestoga." },
  { code: "C", label: "Containers", maxWeightLbs: 44000, subtypes: "Container, insulated container, and refrigerated container." },
  { code: "D", label: "Standard Decks", maxWeightLbs: 48000, subtypes: "Step deck, drop deck, flatbed or step deck, and step deck or RGN." },
  { code: "K", label: "Specialized Decks", maxWeightLbs: 65000, subtypes: "RGN, lowboy, double drop, Landoll, dump, hotshot, stretch, and heavy-haul decks." },
  { code: "B", label: "Dry Bulk", maxWeightLbs: 50000, subtypes: "Hopper bottom and pneumatic dry bulk." },
  { code: "Z", label: "Hazardous Materials", maxWeightLbs: 45000, subtypes: "Van hazmat, reefer hazmat, and flatbed hazmat." },
  { code: "O", label: "Other Equipment", maxWeightLbs: 45000, subtypes: "Auto carrier, conveyor, power only, and sprinter." },
  { code: "T", label: "Tankers", maxWeightLbs: 48000, subtypes: "Aluminum tanker, steel tanker, and intermodal tanker." },
];

const CLASS_BY_CODE = Object.fromEntries(EQUIPMENT_CLASSES.map((item) => [item.code, item])) as Record<EquipmentClassCode, EquipmentClass>;

const TYPE_CLASSES: Record<string, EquipmentClassCode[]> = {
  V: ["V"], VA: ["V"], VW: ["V"], VS: ["V", "N"], V2: ["V", "S"], VI: ["V", "S"], VN: ["V", "R"],
  VG: ["V"], VL: ["V", "S"], VF: ["V", "F"], VR: ["V", "R"], VP: ["V"], VV: ["V", "S"], VC: ["V", "S"],
  VM: ["V", "S"], FR: ["V", "F", "R"], IR: ["V", "R", "S"], RV: ["V", "R", "S"], VT: ["V", "F"],
  F: ["F"], FA: ["F"], F2: ["F"], MX: ["F", "K"], FD: ["F", "D"], FO: ["F"], FC: ["F"], FS: ["F"],
  FT: ["F"], FM: ["F"], BT: ["F", "K"], TT: ["F", "K"],
  R: ["R"], RA: ["R"], R2: ["R"], RN: ["R"], RL: ["R"], RP: ["R"], RM: ["R"],
  MV: ["S"], VH: ["S"], OT: ["S"], VB: ["S"], V3: ["S"],
  CN: ["N"], FN: ["N"], SN: ["N"],
  C: ["C"], CI: ["C"], CR: ["C"],
  SD: ["D"], DD: ["D", "K"], SR: ["D", "K"],
  LA: ["K"], DT: ["K"], FH: ["K"], LB: ["K"], LR: ["K"], LO: ["K"], RG: ["K"], ST: ["K"],
  HB: ["B"], NU: ["B"],
  FZ: ["Z"], RZ: ["Z"], VZ: ["Z"],
  AC: ["O"], CV: ["O"], PO: ["O"], PL: ["O"], PT: ["O"], SV: ["O"], SZ: ["O"], SC: ["O"], SM: ["O"], SB: ["SB"], BR: ["O"], BZ: ["O"],
  TA: ["T"], TN: ["T"], TS: ["T"],
};

export type ClassifiedEquipment = {
  equipmentCode: string;
  equipmentClass: EquipmentClassCode;
  equipmentClasses: EquipmentClassCode[];
  equipmentSubtype: string;
};

export function isEquipmentClassCode(value: string): value is EquipmentClassCode {
  return value in CLASS_BY_CODE;
}

export function equipmentClass(code: string): EquipmentClass | null {
  return isEquipmentClassCode(code) ? CLASS_BY_CODE[code] : null;
}

export function parseEquipmentSelection(raw: string | null | undefined): EquipmentClassCode[] {
  const value = String(raw ?? "").trim();
  if (!value || value.toLowerCase() === "any" || value.toLowerCase() === "all") {
    return EQUIPMENT_CLASSES.map((item) => item.code);
  }
  const legacy: Record<string, EquipmentClassCode> = { van: "V", "dry van": "V", reefer: "R", flatbed: "F" };
  const parts = value.split(/[,\s|+]+/).map((part) => part.trim()).filter(Boolean);
  const codes: EquipmentClassCode[] = [];
  for (const part of parts) {
    const mapped = legacy[part.toLowerCase()] ?? part.toUpperCase();
    if (isEquipmentClassCode(mapped) && !codes.includes(mapped)) codes.push(mapped);
  }
  return codes.length ? codes : ["V"];
}

export function parseEquipmentMode(raw: string | null | undefined): EquipmentMode {
  return String(raw ?? "").toLowerCase() === "only" ? "only" : "all";
}

export function serializeEquipmentSelection(codes: EquipmentClassCode[]): string {
  const unique = EQUIPMENT_CLASSES.map((item) => item.code).filter((code) => codes.includes(code));
  return unique.length ? unique.join(",") : "V";
}

export type WeightCap = {
  overallLbs: number | null;
  byClass: Partial<Record<EquipmentClassCode, number>>;
};

export const EMPTY_WEIGHT_CAP: WeightCap = { overallLbs: null, byClass: {} };

export const WEIGHT_CAP_PRESETS = [2000, 5000, 10000, 20000] as const;

export function legalMaxForSelection(codes: EquipmentClassCode[]): number {
  const selected = codes.length ? codes : (["V"] as EquipmentClassCode[]);
  return Math.max(...selected.map((code) => CLASS_BY_CODE[code].maxWeightLbs));
}

export function parseMaxWeightLbs(raw: string | number | null | undefined): number | null {
  if (raw == null || raw === "") return null;
  const value = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, "").trim());
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value);
}

export function clampWeightLbs(lbs: number, legalMax: number): number {
  return Math.min(legalMax, Math.max(1, Math.round(lbs)));
}

export function parseClassCaps(raw: string | null | undefined): Partial<Record<EquipmentClassCode, number>> {
  const caps: Partial<Record<EquipmentClassCode, number>> = {};
  for (const part of String(raw ?? "").split(",")) {
    const [codeRaw, weightRaw] = part.split(":");
    const code = String(codeRaw ?? "").trim().toUpperCase();
    const weight = parseMaxWeightLbs(weightRaw);
    if (isEquipmentClassCode(code) && weight != null) caps[code] = weight;
  }
  return caps;
}

export function serializeClassCaps(caps: Partial<Record<EquipmentClassCode, number>>): string {
  return EQUIPMENT_CLASSES
    .map((item) => item.code)
    .filter((code) => caps[code] != null)
    .map((code) => `${code}:${caps[code]}`)
    .join(",");
}

export function normalizeWeightCap(cap: WeightCap | null | undefined, codes: EquipmentClassCode[]): WeightCap {
  const selected = codes.length ? codes : (["V"] as EquipmentClassCode[]);
  const legalOverall = legalMaxForSelection(selected);
  const overall = cap?.overallLbs != null ? clampWeightLbs(cap.overallLbs, legalOverall) : null;
  const byClass: Partial<Record<EquipmentClassCode, number>> = {};
  for (const code of selected) {
    const value = cap?.byClass?.[code];
    if (value == null) continue;
    const clamped = clampWeightLbs(value, CLASS_BY_CODE[code].maxWeightLbs);
    if (clamped < CLASS_BY_CODE[code].maxWeightLbs) byClass[code] = clamped;
  }
  return {
    overallLbs: overall != null && overall < legalOverall ? overall : null,
    byClass,
  };
}

export function weightCapIsCustom(cap: WeightCap | null | undefined): boolean {
  return Boolean(cap?.overallLbs != null || (cap?.byClass && Object.keys(cap.byClass).length));
}

export function classEffectiveMaxLbs(code: EquipmentClassCode, cap: WeightCap | null | undefined): number {
  const legal = CLASS_BY_CODE[code].maxWeightLbs;
  let effective = legal;
  if (cap?.overallLbs != null) effective = Math.min(effective, cap.overallLbs);
  if (cap?.byClass?.[code] != null) effective = Math.min(effective, cap.byClass[code]!);
  return effective;
}

export function selectionEffectiveMaxLbs(codes: EquipmentClassCode[], cap: WeightCap | null | undefined): number {
  const selected = codes.length ? codes : (["V"] as EquipmentClassCode[]);
  return Math.max(...selected.map((code) => classEffectiveMaxLbs(code, cap)));
}

export function equipmentButtonLabel(codes: EquipmentClassCode[], cap: WeightCap | null | undefined = EMPTY_WEIGHT_CAP): string {
  const base = !codes.length || codes.length === EQUIPMENT_CLASSES.length
    ? "All Equipment"
    : codes.length === 1
      ? `${CLASS_BY_CODE[codes[0]].code} · ${CLASS_BY_CODE[codes[0]].label}`
      : `${codes.join(", ")} (${codes.length} selected)`;
  if (!weightCapIsCustom(cap)) return base;
  return `${base} (≤ ${selectionEffectiveMaxLbs(codes, cap).toLocaleString("en-US")} lbs)`;
}

export function equipmentCapacitySummary(codes: EquipmentClassCode[], cap: WeightCap | null | undefined = EMPTY_WEIGHT_CAP): string {
  const selected = (codes.length ? codes : (["V"] as EquipmentClassCode[])).map((code) => CLASS_BY_CODE[code]);
  const legal = selected.length === 1
    ? `${selected[0].code} max ${selected[0].maxWeightLbs.toLocaleString("en-US")} lbs`
    : (() => {
        const weights = selected.map((item) => item.maxWeightLbs);
        const min = Math.min(...weights);
        const max = Math.max(...weights);
        return min === max
          ? `Selected max ${min.toLocaleString("en-US")} lbs`
          : `Selected max ${min.toLocaleString("en-US")}–${max.toLocaleString("en-US")} lbs`;
      })();
  if (!weightCapIsCustom(cap)) return legal;
  const active = selectionEffectiveMaxLbs(codes, cap);
  const defaultLabel = selected.length === 1
    ? `Default: ${selected[0].maxWeightLbs.toLocaleString("en-US")} lbs`
    : `Default: ${legalMaxForSelection(codes).toLocaleString("en-US")} lbs`;
  return `${defaultLabel} · Active cap: ${active.toLocaleString("en-US")} lbs`;
}

function classesForType(code: string): EquipmentClassCode[] {
  return TYPE_CLASSES[code.toUpperCase()] ?? (isEquipmentClassCode(code.toUpperCase()) ? [code.toUpperCase() as EquipmentClassCode] : []);
}

function knownEquipmentCode(value: string): string {
  const code = value.trim().toUpperCase();
  return code && (TYPE_CLASSES[code] || isEquipmentClassCode(code)) ? code : "";
}

export function classifyEquipment(equipment: string, explicitCode?: string): ClassifiedEquipment {
  const raw = (equipment ?? "").trim();
  const lower = `${explicitCode ?? ""} ${raw}`.trim().toLowerCase();
  const labeled = raw.toUpperCase().match(/^([A-Z][A-Z0-9]{0,2})\s*[·\-]/);
  let code = knownEquipmentCode(explicitCode ?? "") || knownEquipmentCode(raw) || knownEquipmentCode(labeled?.[1] ?? "");

  if (!code) {
    if (/hazmat|hazard/.test(lower)) code = /reefer|refrig/.test(lower) ? "RZ" : /flat/.test(lower) ? "FZ" : "VZ";
    else if (/tanker|tank trailer|stainless tank/.test(lower)) code = /steel/.test(lower) ? "TS" : /intermodal/.test(lower) ? "TN" : "TA";
    else if (/conestoga/.test(lower)) code = /step/.test(lower) ? "SN" : /flat/.test(lower) ? "FN" : "CN";
    else if (/container/.test(lower)) code = /refrig|reefer/.test(lower) ? "CR" : /insul/.test(lower) ? "CI" : "C";
    else if (/hopper|pneumatic|dry bulk|bulk/.test(lower)) code = /pneumatic/.test(lower) ? "NU" : "HB";
    else if (/lowboy|rgn|removable gooseneck|landoll|dump trailer|stretch|heavy haul/.test(lower)) code = /lowboy/.test(lower) ? "LB" : "RG";
    else if (/flatbed\s*\/\s*step|flatbed or step|flat or step|flatbed\/step/.test(lower)) code = "FD";
    else if (/step\s*deck|stepdeck|drop deck/.test(lower)) code = "SD";
    else if (/van or reefer|van\/reefer|reefer or van/.test(lower)) code = "VR";
    else if (/van or flat|flat or van|van\/flat|flat\/van/.test(lower)) code = "VF";
    else if (/reefer|refrig/.test(lower)) code = "R";
    else if (/flat\s*bed|flatbed/.test(lower)) code = "F";
    else if (/insulated van|moving van|hotshot van|open[ -]?top|roller bed|specialized van|curtain van/.test(lower)) {
      code = /insul/.test(lower) ? "VI" : /hotshot/.test(lower) ? "VH" : /open/.test(lower) ? "OT" : /roller/.test(lower) ? "VB" : /curtain/.test(lower) ? "VC" : "MV";
    }
    else if (/box truck|straight truck|straight box/.test(lower)) code = "SB";
    else if (/power only|auto carrier|sprinter/.test(lower)) code = "PO";
    else if (/van/.test(lower)) code = "V";
    else code = "O";
  }

  const equipmentClasses = classesForType(code);
  const equipmentClass = equipmentClasses[0] ?? "O";
  const subtype = equipment.trim() || CLASS_BY_CODE[equipmentClass].label;
  return { equipmentCode: code, equipmentClass, equipmentClasses, equipmentSubtype: subtype };
}

export function loadMatchesEquipment(
  load: { equipment?: string; equipmentCode?: string; equipmentClass?: string; equipmentClasses?: string[] },
  selected: EquipmentClassCode[],
  mode: EquipmentMode,
): boolean {
  if (!selected.length || selected.length === EQUIPMENT_CLASSES.length) return true;
  const classified = load.equipmentCode && load.equipmentClasses?.length
    ? {
        equipmentCode: load.equipmentCode,
        equipmentClass: isEquipmentClassCode(String(load.equipmentClass ?? ""))
          ? load.equipmentClass as EquipmentClassCode
          : classifyEquipment(load.equipment ?? "", load.equipmentCode).equipmentClass,
        equipmentClasses: load.equipmentClasses.filter(isEquipmentClassCode),
      }
    : classifyEquipment(load.equipment ?? "", load.equipmentCode);
  if (mode === "only") return selected.includes(classified.equipmentClass);
  return classified.equipmentClasses.some((code) => selected.includes(code));
}

export function matchingSelectedClasses(
  load: { equipment?: string; equipmentCode?: string; equipmentClass?: string; equipmentClasses?: string[] },
  selected: EquipmentClassCode[],
  mode: EquipmentMode,
): EquipmentClassCode[] {
  const active = selected.length ? selected : (["V"] as EquipmentClassCode[]);
  const classified = load.equipmentCode && load.equipmentClasses?.length
    ? {
      equipmentCode: load.equipmentCode,
      equipmentClass: isEquipmentClassCode(String(load.equipmentClass ?? "")) ? load.equipmentClass as EquipmentClassCode : classifyEquipment(load.equipment ?? "", load.equipmentCode).equipmentClass,
      equipmentClasses: load.equipmentClasses.filter(isEquipmentClassCode),
    }
    : classifyEquipment(load.equipment ?? "", load.equipmentCode);
  if (mode === "only") {
    return active.filter((code) => code === classified.equipmentClass);
  }
  return active.filter((code) => classified.equipmentClasses.includes(code));
}

export function loadFitsEquipmentWeight(
  load: { weightLbs?: number | null; equipment?: string; equipmentCode?: string; equipmentClass?: string; equipmentClasses?: string[] },
  selected: EquipmentClassCode[],
  mode: EquipmentMode,
  cap: WeightCap | null | undefined = EMPTY_WEIGHT_CAP,
): boolean {
  const matching = matchingSelectedClasses(load, selected, mode);
  if (!matching.length) return false;
  if (load.weightLbs == null || load.weightLbs <= 0) return !weightCapIsCustom(cap);
  return matching.some((code) => load.weightLbs! <= classEffectiveMaxLbs(code, cap));
}

export function loadPassesEquipmentFilter(
  load: { weightLbs?: number | null; equipment?: string; equipmentCode?: string; equipmentClass?: string; equipmentClasses?: string[] },
  selected: EquipmentClassCode[],
  mode: EquipmentMode,
  cap: WeightCap | null | undefined = EMPTY_WEIGHT_CAP,
): boolean {
  return loadMatchesEquipment(load, selected, mode) && loadFitsEquipmentWeight(load, selected, mode, cap);
}

export function formatWeightCapacity(load: {
  weightLbs?: number | null;
  equipment?: string;
  equipmentCode?: string;
  equipmentClass?: string;
  equipmentClasses?: string[];
}, selected: EquipmentClassCode[] = [], mode: EquipmentMode = "all", cap: WeightCap | null | undefined = EMPTY_WEIGHT_CAP): string {
  const classified = classifyEquipment(load.equipment ?? "", load.equipmentCode);
  const matching = matchingSelectedClasses({ ...load, ...classified }, selected.length ? selected : [classified.equipmentClass], mode);
  const fitCode = matching.find((code) => load.weightLbs == null || load.weightLbs <= classEffectiveMaxLbs(code, cap))
    ?? classified.equipmentClass;
  const effective = classEffectiveMaxLbs(fitCode, cap);
  const custom = weightCapIsCustom(cap) && effective < CLASS_BY_CODE[fitCode].maxWeightLbs;
  const short = custom
    ? `≤ ${effective.toLocaleString("en-US")} lbs`
    : `${Math.round(CLASS_BY_CODE[fitCode].maxWeightLbs / 1000)}k max`;
  if (load.weightLbs == null || load.weightLbs <= 0) return `Weight not listed · ${fitCode} ${short}`;
  const weight = `${Math.round(load.weightLbs).toLocaleString("en-US")} lbs`;
  if (load.weightLbs > effective) return `${weight} · Over ${fitCode} (${short})`;
  return `${weight} · Fits ${fitCode} (${short})`;
}

export function compactWeightLabel(load: {
  weightLbs?: number | null;
  equipment?: string;
  equipmentCode?: string;
  equipmentClass?: string;
  equipmentClasses?: string[];
}, selected: EquipmentClassCode[] = [], mode: EquipmentMode = "all", cap: WeightCap | null | undefined = EMPTY_WEIGHT_CAP): string {
  return formatWeightCapacity(load, selected, mode, cap).replace(/\((\d+k max)\)/, "$1").replace(/\(≤ ([^)]+)\)/, "≤ $1");
}
