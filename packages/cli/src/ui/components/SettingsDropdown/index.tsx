import React, { useEffect, useState } from "react";
import { useInput } from "ink";
import {
  compactBudget,
  findModelPrice,
  getDefaultAutoCompactWindowFor,
  getDefaultSettingsTarget,
  retainTokensForThreshold,
  type ContextSettingsChange,
  type ModelConfigSelection,
  type ModelPrice,
  type SettingsTarget,
} from "@vegamo/deepcode-core";
import DropdownMenu from "../DropdownMenu";
import SaveScopeSelector from "../SaveScopeSelector";
import { formatInteger } from "../../core/usage-format";

export type SettingsDropdownConfig = ModelConfigSelection & {
  contextWindow: number;
  autoCompactWindow: number;
  toolOutputPruning?: boolean;
  pricing?: Record<string, ModelPrice>;
};

type Step = "menu" | "compaction" | "pruning";

type CompactionOption = { threshold: number | null; label: string; description: string };

/** Thresholds offered besides the default; those the window cannot hold are hidden. */
const COMPACTION_PRESETS: { threshold: number; description: string }[] = [
  { threshold: 100_000, description: "Más barato y rápido; olvida detalles antes y compacta más seguido." },
  { threshold: 150_000, description: "Algo más barato que el predeterminado." },
  { threshold: 300_000, description: "Recuerda más; cada petición de una sesión larga cuesta más." },
  { threshold: 500_000, description: "Recuerda mucho; sesiones largas caras y más lentas." },
];

export function buildCompactionOptions(contextWindow: number): CompactionOption[] {
  const fits = (threshold: number) => {
    try {
      return (
        compactBudget(contextWindow, threshold, { retainTokens: retainTokensForThreshold(threshold) }).threshold ===
        threshold
      );
    } catch {
      return false;
    }
  };
  const defaultThreshold = getDefaultAutoCompactWindowFor(contextWindow);
  const options: CompactionOption[] = COMPACTION_PRESETS.filter((preset) => fits(preset.threshold)).map((preset) => ({
    threshold: preset.threshold,
    label: `A los ${formatInteger(preset.threshold)} tokens`,
    description: preset.description,
  }));
  const defaultOption: CompactionOption = {
    threshold: null,
    label: `Predeterminado (${formatInteger(defaultThreshold)} tokens)`,
    description: "Equilibrio recomendado entre memoria y costo.",
  };
  const insertAt = options.findIndex((option) => option.threshold! > defaultThreshold);
  options.splice(insertAt === -1 ? options.length : insertAt, 0, defaultOption);
  return options;
}

export const PRUNING_OPTIONS = [
  {
    enabled: true,
    label: "Activada (recomendado)",
    description: "No reenvía salidas viejas de herramientas; ahorra tokens y conserva el historial.",
  },
  { enabled: false, label: "Desactivada", description: "Envía todas las salidas en cada petición; más caro." },
];

function describeModel(config: SettingsDropdownConfig): string {
  const thinking = config.thinkingEnabled ? `pensamiento ${config.reasoningEffort}` : "sin pensamiento";
  const price = findModelPrice(config.model, config.pricing);
  // Short enough to fit an 80-column terminal next to the label.
  const cost = price ? ` (US$ ${price.cacheMiss.toFixed(2).replace(".", ",")}/1M)` : "";
  return `${config.model}, ${thinking}${cost}`;
}

type Props = {
  open: boolean;
  projectRoot: string;
  config: SettingsDropdownConfig;
  width: number;
  onClose: () => void;
  /** Opens the existing model and thinking menu. */
  onOpenModel: () => void;
  onSave: (change: ContextSettingsChange, target: SettingsTarget) => string | Promise<string>;
  onStatusMessage?: (message: string | null) => void;
};

export default function SettingsDropdown({
  open,
  projectRoot,
  config,
  width,
  onClose,
  onOpenModel,
  onSave,
  onStatusMessage,
}: Props): React.ReactElement | null {
  const [step, setStep] = useState<Step | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [target, setTarget] = useState<SettingsTarget>("user");

  useEffect(() => {
    setStep(open ? "menu" : null);
    setActiveIndex(0);
    if (open) setTarget(getDefaultSettingsTarget(projectRoot));
  }, [open, projectRoot]);

  const compactionOptions = buildCompactionOptions(config.contextWindow);
  const defaultThreshold = getDefaultAutoCompactWindowFor(config.contextWindow);
  const currentCompactionIndex = Math.max(
    0,
    compactionOptions.findIndex((option) => (option.threshold ?? defaultThreshold) === config.autoCompactWindow)
  );
  const pruningEnabled = config.toolOutputPruning !== false;
  const optionCount = step === "compaction" ? compactionOptions.length : step === "pruning" ? 2 : 3;

  function save(change: ContextSettingsChange): void {
    onClose();
    Promise.resolve()
      .then(() => onSave(change, target))
      .then((message) => {
        if (message) onStatusMessage?.(message);
      })
      .catch((error) => {
        onStatusMessage?.(`No se pudo guardar: ${error instanceof Error ? error.message : String(error)}`);
      });
  }

  function select(): void {
    if (step === "menu") {
      if (activeIndex === 0) {
        onClose();
        onOpenModel();
      } else if (activeIndex === 1) {
        setStep("compaction");
        setActiveIndex(currentCompactionIndex);
      } else {
        setStep("pruning");
        setActiveIndex(pruningEnabled ? 0 : 1);
      }
      return;
    }
    if (step === "compaction") {
      const option = compactionOptions[activeIndex];
      if (option) save({ kind: "compaction", autoCompactWindow: option.threshold });
      return;
    }
    save({ kind: "pruning", enabled: PRUNING_OPTIONS[activeIndex]?.enabled ?? true });
  }

  useInput(
    (input, key) => {
      if (!step) return;
      if (step !== "menu" && !key.ctrl && !key.meta && !key.shift && (key.leftArrow || key.rightArrow)) {
        setTarget(key.leftArrow ? "user" : "project");
        return;
      }
      if (key.upArrow) {
        setActiveIndex((index) => (index - 1 + optionCount) % optionCount);
        return;
      }
      if (key.downArrow) {
        setActiveIndex((index) => (index + 1) % optionCount);
        return;
      }
      if ((input === " " && !key.ctrl && !key.meta) || (key.return && !key.shift && !key.meta)) {
        select();
        return;
      }
      if (key.escape) {
        if (step === "menu") onClose();
        else {
          setActiveIndex(step === "compaction" ? 1 : 2);
          setStep("menu");
        }
        return;
      }
      if (key.tab) onClose();
    },
    { isActive: open }
  );

  if (!open || !step) return null;

  const items =
    step === "menu"
      ? [
          { key: "model", label: "Modelo y pensamiento", description: describeModel(config) },
          {
            key: "compaction",
            label: "Compactación automática",
            description: `a los ${formatInteger(config.autoCompactWindow)} tokens`,
          },
          { key: "pruning", label: "Poda de salidas viejas", description: pruningEnabled ? "activada" : "desactivada" },
        ]
      : step === "compaction"
        ? compactionOptions.map((option, index) => ({
            key: String(option.threshold),
            label: option.label,
            description: option.description,
            selected: index === currentCompactionIndex,
          }))
        : PRUNING_OPTIONS.map((option) => ({
            key: String(option.enabled),
            label: option.label,
            description: option.description,
            selected: option.enabled === pruningEnabled,
          }));

  const title =
    step === "menu" ? "Ajustes" : step === "compaction" ? "Compactación automática" : "Poda de salidas viejas";
  const helpText = step === "menu" ? "Enter elegir · Esc cerrar" : "Enter aplicar · Esc volver · ←→ dónde guardar";

  return (
    <DropdownMenu
      width={width}
      title={title}
      helpText={helpText}
      items={items}
      activeIndex={activeIndex}
      activeColor="#229ac3"
      maxVisible={7}
      footer={step === "menu" ? undefined : <SaveScopeSelector target={target} />}
    />
  );
}
