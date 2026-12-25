"use client";

import { useEffect } from "react";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import type { LiveDriver } from "@/lib/types";
import "leaflet/dist/leaflet.css";

function truckIcon(status: LiveDriver["etaStatus"]) {
  const color = status === "Delayed" ? "#ef6b6b" : status === "At Risk" ? "#e8a317" : "#3ecfbf";
  return L.divIcon({
    className: "",
    html: `<div style="width:16px;height:16px;border-radius:50%;background:${color};border:2px solid #0c1118;box-shadow:0 0 0 4px ${color}55"></div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
}

function Fit({ drivers }: { drivers: LiveDriver[] }) {
  const map = useMap();
  const fitted = drivers.length > 0;
  useEffect(() => {
    if (!fitted) return;
    const bounds = L.latLngBounds(drivers.map((d) => [d.position.lat, d.position.lon] as [number, number]));
    map.fitBounds(bounds.pad(0.25));
    // Fit once when the fleet first arrives so live marker updates do not steal the viewport.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitted, map]);
  return null;
}

export function FleetMap({
  drivers,
  selectedId,
  onSelect,
}: {
  drivers: LiveDriver[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="map">
      <MapContainer center={[39.5, -96.5]} zoom={4} scrollWheelZoom style={{ height: "100%", width: "100%" }}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Fit drivers={drivers} />
        {drivers.filter((driver) => driver.telemetryKind !== "live" || driver.assignment).map((driver) => (
          <Polyline
            key={`${driver.id}-route`}
            positions={driver.corridor.waypoints.map((p) => [p.lat, p.lon] as [number, number])}
            pathOptions={{ color: driver.id === selectedId ? "#e8a317" : "#6aa8ff", weight: 3, opacity: 0.7 }}
          />
        ))}
        {drivers.map((driver) => (
          <Marker
            key={driver.id}
            position={[driver.position.lat, driver.position.lon]}
            icon={truckIcon(driver.etaStatus)}
            eventHandlers={{ click: () => onSelect(driver.id) }}
          >
            <Popup>
              <strong>{driver.name}</strong>
              <div>{driver.truckNumber} · {driver.corridor.highways}</div>
              <div>{driver.position.speedMph} mph · {driver.etaStatus}</div>
              <div>{driver.telemetryKind === "live" ? driver.telemetryLabel : "ELD: Simulated — not a live GPS device"}</div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
