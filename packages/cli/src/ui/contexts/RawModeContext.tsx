import { t } from "colmena-core";
import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import type { DropdownMenuItem } from "../components/DropdownMenu";
import { readRawMode } from "../../common/cli-config";

export enum RawMode {
  None = "Normal mode",
  Lite = "Lite mode",
  Raw = "Raw scrollback mode",
}
export const RAW_COMMAND_MODELS: DropdownMenuItem[] = [
  {
    get label() {
      return t("cliUi.liteMode");
    },
    key: RawMode.Lite,
    get description() {
      return t("cliUi.liteModeDesc");
    },
  },
  {
    get label() {
      return t("cliUi.normalMode");
    },
    key: RawMode.None,
    get description() {
      return t("cliUi.normalModeDesc");
    },
  },
  {
    get label() {
      return t("cliUi.rawMode");
    },
    key: RawMode.Raw,
    get description() {
      return t("cliUi.rawModeDesc");
    },
  },
];

type RawModeContextValue = {
  mode: RawMode;
  setMode: React.Dispatch<React.SetStateAction<RawMode>>;
  // The mode that was active right before the most recent mode transition.
  previousMode: RawMode;
};

const RawModeContext = createContext<RawModeContextValue>({
  mode: RawMode.Lite,
  setMode: () => {},
  previousMode: RawMode.Lite,
});

export function useRawModeContext() {
  const context = useContext(RawModeContext);
  if (!context) {
    throw new Error("useRawModeContext must be used within a RawModeProvider");
  }
  return context;
}

export const RawModeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [mode, _setMode] = useState<RawMode>(() => (readRawMode() === "normal" ? RawMode.None : RawMode.Lite));
  const previousModeRef = useRef<RawMode>(mode);

  const setMode = useCallback<React.Dispatch<React.SetStateAction<RawMode>>>((next) => {
    _setMode((current) => {
      const resolved = typeof next === "function" ? (next as (prev: RawMode) => RawMode)(current) : next;
      if (resolved !== current) {
        previousModeRef.current = current;
      }
      return resolved;
    });
  }, []);

  return (
    <RawModeContext.Provider value={{ mode, setMode, previousMode: previousModeRef.current }}>
      {children}
    </RawModeContext.Provider>
  );
};
