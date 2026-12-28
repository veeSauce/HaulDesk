"use client";

import { useEffect, useState } from "react";
import {
  EMPTY_WEIGHT_CAP,
  EQUIPMENT_CLASSES,
  equipmentButtonLabel,
  equipmentCapacitySummary,
  type EquipmentClassCode,
  type EquipmentMode,
} from "@/lib/equipment";

export function EquipmentPicker({
  codes,
  mode,
  onApply,
}: {
  codes: EquipmentClassCode[];
  mode: EquipmentMode;
  onApply: (codes: EquipmentClassCode[], mode: EquipmentMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftCodes, setDraftCodes] = useState<EquipmentClassCode[]>(codes);
  const [draftMode, setDraftMode] = useState<EquipmentMode>(mode);

  useEffect(() => {
    if (!open) return;
    setDraftCodes(codes);
    setDraftMode(mode);
  }, [open, codes, mode]);

  function toggle(code: EquipmentClassCode) {
    setDraftCodes((current) => current.includes(code) ? current.filter((item) => item !== code) : [...current, code]);
  }

  return (
    <div className="equip-picker">
      <button type="button" className="equip-trigger" onClick={() => setOpen(true)}>
        <span>{equipmentButtonLabel(codes, EMPTY_WEIGHT_CAP)}</span>
        <span className="equip-capacity">{equipmentCapacitySummary(codes, EMPTY_WEIGHT_CAP)}</span>
      </button>
      {open ? (
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <div className="modal equip-modal" onClick={(event) => event.stopPropagation()}>
            <div className="row">
              <div className="grow">
                <h2 style={{ margin: 0 }}>Equipment Type</h2>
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
            <p className="small muted">Weight lbs on the search bar is the only load-weight cap. Empty keeps each class legal max.</p>
            <div className="row equip-actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const nextCodes = draftCodes.length ? draftCodes : (["V"] as EquipmentClassCode[]);
                  onApply(nextCodes, draftMode);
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
