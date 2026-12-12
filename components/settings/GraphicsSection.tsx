"use client";

import { useState, useSyncExternalStore } from "react";
import { Box, Cpu, Gauge, MonitorSmartphone, RotateCw, Sparkles, Wand2 } from "lucide-react";
import { Companion } from "@/components/companions/Companion";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { formatSpark } from "@/lib/economy/format";
import {
  notifyDevicePrefs,
  storeMotionPreference,
  storeNo3d,
  subscribeDevicePrefs,
  subscribeSystemMotion,
  systemPrefersReducedMotion,
} from "@/lib/settings/client-prefs";
import type { CompanionChoice, SettingsPatch, UserSettings } from "@/lib/settings/schema";
import { pickTier, probeCapabilities, QUALITY_PROFILES, QUALITY_TIERS, readQualityOverride, writeQualityOverride, type QualityTier } from "@/lib/three/quality";
import { Card, ChoiceCards, Note, SectionHeader, SettingRow, Switch } from "./controls";
import { ThemePicker } from "./ThemePicker";
import { useToast } from "./Toaster";

type QualityChoice = QualityTier | "auto";

const TIER_COPY: Record<QualityTier, { title: string; body: string; who: string }> = {
  low: { title: "Low", body: "No post-processing, baked shadows.", who: "Older phones, or saving battery." },
  medium: { title: "Medium", body: "Bloom only, baked shadows.", who: "Good phones and most laptops." },
  high: { title: "High", body: "Bloom and ambient occlusion, soft shadows.", who: "Desktops and recent Macs." },
  ultra: { title: "Ultra", body: "Bloom, ambient occlusion, depth of field and soft high-resolution shadows.", who: "High-end desktop graphics cards." },
};

const textureLabel = (px: number) => `${px / 1024}K globe`;

// The capability probe creates a throwaway WebGL context, so it runs once per page load.
let detected: QualityTier | null = null;
const readDetected = (): QualityTier | null => (detected ??= pickTier(probeCapabilities()));
const noSubscribe = () => () => {};

// Storage can throw (disabled cookies, some private modes); treat that as "no override".
function readOverride(): QualityTier | null {
  try {
    return readQualityOverride();
  } catch {
    return null;
  }
}

export function GraphicsSection({
  settings,
  save,
  companion,
}: {
  settings: UserSettings;
  save: (patch: SettingsPatch, success?: string, onError?: () => void) => void;
  companion: CompanionChoice;
}) {
  const toast = useToast();
  const override = useSyncExternalStore(subscribeDevicePrefs, readOverride, () => null);
  const device = useSyncExternalStore(noSubscribe, readDetected, () => null);
  const systemReduced = useSyncExternalStore(subscribeSystemMotion, systemPrefersReducedMotion, () => false);
  const [changedQuality, setChangedQuality] = useState(false);

  const reduced = settings.motion === "reduced";
  const no3d = settings.graphics.no3d;
  const effectiveReduced = reduced || systemReduced;

  function chooseQuality(q: QualityChoice) {
    try {
      writeQualityOverride(q === "auto" ? null : q);
    } catch {
      toast({ tone: "error", message: "This browser blocked local storage, so the quality setting can't be saved here." });
      return;
    }
    notifyDevicePrefs();
    setChangedQuality(true);
    toast({ message: q === "auto" ? "Quality is back on auto for this device." : `Quality locked to ${TIER_COPY[q].title.toLowerCase()} on this device.` });
  }

  function setReduced(on: boolean) {
    storeMotionPreference(on ? "reduced" : "system");
    save({ motion: on ? "reduced" : "system" }, on ? "Motion reduced across EcoSpark." : "Motion follows your system setting again.", () =>
      storeMotionPreference(on ? "system" : "reduced"),
    );
  }

  function setNo3d(on: boolean) {
    storeNo3d(on);
    save({ graphics: { no3d: on } }, on ? "3D scenes are off. You'll see still images instead." : "3D scenes are back on.", () => storeNo3d(!on));
  }

  const autoBadge = device ? (
    <span className="rounded-full border border-line px-2 py-0.5 text-[0.6875rem] text-text-3">This device: {TIER_COPY[device].title}</span>
  ) : null;

  return (
    <div className="space-y-5">
      <SectionHeader
        id="settings-graphics-title"
        icon={MonitorSmartphone}
        title="Graphics and motion"
        description="Balance looks against smoothness and battery. Quality is saved on this device; motion and 3D follow your account."
      />

      <ThemePicker />

      <Card
        title="Rendering quality"
        description="Sets how detailed the globe and other 3D scenes are."
        aside={
          <span className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs text-text-3">
            <Cpu className="size-3.5" aria-hidden /> Saved on this device
          </span>
        }
      >
        {no3d && (
          <Note tone="info" className="mb-4">
            No 3D mode is on, so scenes show still images and this setting has no effect until you turn 3D back on.
          </Note>
        )}
        <ChoiceCards<QualityChoice>
          name="quality"
          legend="Rendering quality"
          value={override ?? "auto"}
          onChange={chooseQuality}
          className="md:grid-cols-2"
          options={[
            {
              value: "auto",
              title: "Auto",
              badge: (
                <>
                  <span className="rounded-full bg-accent/12 px-2 py-0.5 text-[0.6875rem] font-medium text-accent">Recommended</span>
                  {autoBadge}
                </>
              ),
              body: "Picks a tier from this device's graphics, memory and screen, then steps down for a moment if frames start to drop.",
              icon: <Wand2 className="size-5" aria-hidden />,
            },
            ...QUALITY_TIERS.map((tier) => {
              const p = QUALITY_PROFILES[tier];
              const copy = TIER_COPY[tier];
              return {
                value: tier,
                title: copy.title,
                body: (
                  <>
                    {textureLabel(p.globeTexture)}, {formatSpark(p.particles)} particles. {copy.body}{" "}
                    <span className="text-text-2">{copy.who}</span>
                  </>
                ),
                icon: <Gauge className="size-5" aria-hidden />,
              };
            }),
          ]}
        />
        {changedQuality && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-ink-1/60 px-4 py-3">
            <p className="text-sm text-text-2">Scenes pick up the new quality the next time EcoSpark loads.</p>
            <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>
              <RotateCw className="size-3.5" aria-hidden /> Reload now
            </Button>
          </div>
        )}
      </Card>

      <Card title="Motion and 3D">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="divide-y divide-line">
            <SettingRow
              title={
                <span className="flex items-center gap-2">
                  <Sparkles className="size-4 text-accent" aria-hidden /> Reduce motion
                </span>
              }
              description={
                <>
                  Stops idle animation, parallax and camera drift, and makes transitions instant.{" "}
                  {systemReduced ? "Your system already asks for reduced motion, so EcoSpark keeps it reduced either way." : "Off follows your system setting."}
                </>
              }
              control={({ labelId, descId }) => <Switch checked={reduced} labelledBy={labelId} describedBy={descId} onCheckedChange={setReduced} />}
            />
            <SettingRow
              title={
                <span className="flex items-center gap-2">
                  <Box className="size-4 text-accent" aria-hidden /> No 3D mode
                </span>
              }
              description="Swaps the globe and every 3D scene for still images. Everything keeps working, and pages load lighter."
              control={({ labelId, descId }) => <Switch checked={no3d} labelledBy={labelId} describedBy={descId} onCheckedChange={setNo3d} />}
            />
          </div>

          <div className="relative grid place-items-center overflow-hidden rounded-2xl border border-line bg-[radial-gradient(70%_60%_at_50%_45%,color-mix(in_oklab,var(--accent)_14%,transparent),transparent_70%)] p-4">
            <Companion id={companion} size={120} still={effectiveReduced} />
            <p className={cn("mt-2 text-center text-xs", effectiveReduced ? "text-text-3" : "text-accent")}>
              {effectiveReduced ? "Preview: animation reduced" : "Preview: animation on"}
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
