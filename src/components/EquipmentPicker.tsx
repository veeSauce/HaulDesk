"use client";

import { useEffect, useState } from "react";
import {
  EMPTY_WEIGHT_CAP,
  EQUIPMENT_CLASSES,
  WEIGHT_CAP_PRESETS,
  classEffectiveMaxLbs,
  clampWeightLbs,
  equipmentButtonLabel,
  equipmentCapacitySummary,
  legalMaxForSelection,
  normalizeWeightCap,
  parseMaxWeightLbs,
  weightCapIsCustom,
  type EquipmentClassCode,
  type EquipmentMode,
  type WeightCap,
} from "@/lib/equipment";

export function EquipmentPicker({
  codes,
  mode,
  cap,
  onApply,
}: {
  codes: EquipmentClassCode[];
  mode: EquipmentMode;
  cap: WeightCap;
  onApply: (codes: EquipmentClassCode[], mode: EquipmentMode, cap: WeightCap) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftCodes, setDraftCodes] = useState<EquipmentClassCode[]>(codes);
  const [draftMode, setDraftMode] = useState<EquipmentMode>(mode);
  const [draftOverall, setDraftOverall] = useState(cap.overallLbs != null ? String(cap.overallLbs) : "");
  const [draftByClass, setDraftByClass] = useState<Partial<Record<EquipmentClassCode, string>>>({});

  useEffect(() => {
    if (!open) return;
    setDraftCodes(codes);
    setDraftMode(mode);
    setDraftOverall(cap.overallLbs != null ? String(cap.overallLbs) : "");
    setDraftByClass(Object.fromEntries(
      Object.entries(cap.byClass).map(([code, value]) => [code, String(value)]),
    ));
  }, [open, codes, mode, cap]);

  function toggle(code: EquipmentClassCode) {
    setDraftCodes((current) => current.includes(code) ? current.filter((item) => item !== code) : [...current, code]);
  }

  function draftCap(): WeightCap {
    const selected = draftCodes.length ? draftCodes : (["V"] as EquipmentClassCode[]);
    const byClass: WeightCap["byClass"] = {};
    for (const code of selected) {
      const parsed = parseMaxWeightLbs(draftByClass[code]);
      if (parsed != null) byClass[code] = parsed;
    }
    return normalizeWeightCap({
      overallLbs: parseMaxWeightLbs(draftOverall),
      byClass,
    }, selected);
  }

  function applyPreset(value: number | null) {
    if (value == null) {
      setDraftOverall("");
      setDraftByClass({});
      return;
    }
    const selected = draftCodes.length ? draftCodes : (["V"] as EquipmentClassCode[]);
    setDraftOverall(String(clampWeightLbs(value, legalMaxForSelection(selected))));
  }

  const selectedDraft = draftCodes.length ? draftCodes : (["V"] as EquipmentClassCode[]);
  const previewCap = draftCap();
  const legalMax = legalMaxForSelection(selectedDraft);

  return (
    <div className="equip-picker">
      <button type="button" className="equip-trigger" onClick={() => setOpen(true)}>
        <span>{equipmentButtonLabel(codes, cap)}</span>
        <span className="equip-capacity">{equipmentCapacitySummary(codes, cap)}</span>
      </button>
      {open ? (
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <div className="modal equip-modal" onClick={(event) => event.stopPropagation()}>
            <div className="row">
              <div className="grow">
                <h2 style={{ margin: 0 }}>Equipment</h2>
                <p className="small muted" style={{ margin: "4px 0 0" }}>DAT One equipment classes</p>
              </div>
              <button type="button" className="ghost" onClick={() => setOpen(false)}>Cancel</button>
            </div>
            <div className="row equip-mode">
              <button type="button" className={draftMode === "all" ? "primary" : "ghost"} onClick={() => setDraftMode("all")}>ALL</button>
              <button type="button" className={draftMode === "only" ? "primary" : "ghost"} onClick={() => setDraftMode("only")}>ONLY</button>
            </div>
            <p className="small muted">
              {draftMode === "all"
                ? "Results will include ALL the equipment types under the selected option."
                : "Results match only the exact selected equipment codes."}
            </p>
            <div className="row">
              <button type="button" className="ghost" onClick={() => setDraftCodes(EQUIPMENT_CLASSES.map((item) => item.code))}>Select all</button>
              <button type="button" className="ghost" onClick={() => setDraftCodes([])}>Clear</button>
            </div>
            <div className="equip-list">
              {EQUIPMENT_CLASSES.map((item) => (
                <label className="equip-row" key={item.code} title={item.subtypes}>
                  <input
                    type="checkbox"
                    checked={draftCodes.includes(item.code)}
                    onChange={() => toggle(item.code)}
                  />
                  <span className="equip-code">{item.code}</span>
                  <span className="equip-name">{item.label}</span>
                  <span className="equip-max">Max {item.maxWeightLbs.toLocaleString("en-US")} lbs</span>
                  <span className="equip-info" title={item.subtypes} aria-label={`${item.label} subtypes`}>i</span>
                </label>
              ))}
            </div>
            <div className="equip-weight">
              <label className="field">
                <span>Max Load Weight / Remaining Capacity (lbs)</span>
                <input
                  inputMode="numeric"
                  value={draftOverall}
                  onChange={(event) => setDraftOverall(event.target.value)}
                  placeholder={`Full capacity · ${legalMax.toLocaleString("en-US")} lbs`}
                />
              </label>
              <div className="row equip-presets">
                {WEIGHT_CAP_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={parseMaxWeightLbs(draftOverall) === preset ? "primary" : "ghost"}
                    onClick={() => applyPreset(preset)}
                  >
                    {preset.toLocaleString("en-US")}
                  </button>
                ))}
                <button type="button" className={!weightCapIsCustom(previewCap) ? "primary" : "ghost"} onClick={() => applyPreset(null)}>
                  Full Capacity
                </button>
                <button type="button" className="ghost" onClick={() => applyPreset(null)}>Reset</button>
              </div>
              <p className="small">
                Default: {legalMax.toLocaleString("en-US")} lbs
                {" · "}
                Active cap: {classEffectiveMaxLbs(selectedDraft[0], previewCap) === legalMax && selectedDraft.length === 1
                  ? `${legalMax.toLocaleString("en-US")} lbs`
                  : `${Math.max(...selectedDraft.map((code) => classEffectiveMaxLbs(code, previewCap))).toLocaleString("en-US")} lbs`}
              </p>
              {selectedDraft.length > 1 ? (
                <div className="equip-class-caps">
                  <p className="small muted" style={{ margin: 0 }}>Optional remaining capacity per selected class</p>
                  {selectedDraft.map((code) => {
                    const item = EQUIPMENT_CLASSES.find((entry) => entry.code === code)!;
                    return (
                      <label className="field" key={code}>
                        <span>{item.code} · {item.label} remaining (lbs)</span>
                        <input
                          inputMode="numeric"
                          value={draftByClass[code] ?? ""}
                          onChange={(event) => setDraftByClass((current) => ({ ...current, [code]: event.target.value }))}
                          placeholder={`Default ${item.maxWeightLbs.toLocaleString("en-US")}`}
                        />
                      </label>
                    );
                  })}
                </div>
              ) : null}
              <p className="small muted">
                Loads must weigh at or under the lesser of the equipment legal max and this remaining-capacity cap.
                Values above the legal max are clamped. Empty keeps full capacity.
              </p>
            </div>
            <p className="small">{equipmentCapacitySummary(selectedDraft, previewCap)}</p>
            <div className="row equip-actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const nextCodes = draftCodes.length ? draftCodes : (["V"] as EquipmentClassCode[]);
                  onApply(nextCodes, draftMode, draftCap());
                  setOpen(false);
                }}
              >
                Done
              </button>
              <button type="button" className="ghost" onClick={() => setOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export { EMPTY_WEIGHT_CAP };
