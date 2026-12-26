import React, { useState } from "react";
import { useStdout } from "ink";
import {
  getProjectSettingsPath,
  getProjectTrust,
  readProjectSettings,
  resolveCurrentSettings,
  resolveApiKeySetup,
  trustProject,
  type DeepcodingSettings,
  type HeldProjectSetting,
  type SettingsTrace,
} from "colmena-core";
import { ApiKeySetupPrompt } from "./ApiKeySetupPrompt";
import { ProjectTrustPrompt } from "./ProjectTrustPrompt";
import { AppContext } from "../contexts";
import App from "./App";
import { RawModeProvider } from "../contexts";

/**
 * The project's settings that wait for the user's trust, or null when there is nothing to ask: a
 * settings file named with --settings is the user's own choice, and a broken project file is reported
 * by App as before.
 */
function pendingProjectTrust(
  projectRoot: string,
  settingsFile: string | undefined
): { project: DeepcodingSettings; held: HeldProjectSetting[] } | null {
  if (settingsFile !== undefined) return null;
  let project: DeepcodingSettings | null;
  try {
    project = readProjectSettings(projectRoot);
  } catch {
    return null;
  }
  if (!project) return null;
  const trust = getProjectTrust(projectRoot, project);
  return trust.needsDecision ? { project, held: trust.held } : null;
}

const AppContainer: React.FC<{
  projectRoot: string;
  settingsFile?: string;
  version: string;
  initialPrompt: string | undefined;
  resumeSessionId: string | true | undefined;
  forkSessionId: string | undefined;
  onRestart: () => void;
}> = ({ version, projectRoot, settingsFile, initialPrompt, resumeSessionId, forkSessionId, onRestart }) => {
  const { stdout } = useStdout();
  // Asked before App mounts, so no server, status line or warm-up starts until the user decides.
  // Without a terminal there is no one to ask: the held settings simply stay off.
  const [trustQuestion, setTrustQuestion] = useState(() =>
    stdout.isTTY ? pendingProjectTrust(projectRoot, settingsFile) : null
  );
  const [setup, setSetup] = useState(() => {
    if (!stdout.isTTY) return null;
    const trace: SettingsTrace = { sources: {}, ignored: [] };
    const settings = resolveCurrentSettings(projectRoot, settingsFile, trace);
    try {
      return resolveApiKeySetup(settings, trace);
    } catch {
      // Let App report an invalid existing Plus configuration as usual.
      return null;
    }
  });

  if (trustQuestion) {
    return (
      <AppContext.Provider value={{ version: version }}>
        <RawModeProvider>
          <ProjectTrustPrompt
            settingsPath={getProjectSettingsPath(projectRoot)}
            held={trustQuestion.held}
            onDecide={(trusted) => {
              if (trusted) trustProject(projectRoot, trustQuestion.project);
              setTrustQuestion(null);
            }}
          />
        </RawModeProvider>
      </AppContext.Provider>
    );
  }

  return (
    <AppContext.Provider value={{ version: version }}>
      <RawModeProvider>
        <App
          apiKeySetup={setup ? <ApiKeySetupPrompt {...setup} onDone={() => setSetup(null)} /> : null}
          initialPrompt={initialPrompt}
          resumeSessionId={resumeSessionId}
          forkSessionId={forkSessionId}
          projectRoot={projectRoot}
          settingsFile={settingsFile}
          onRestart={onRestart}
        />
      </RawModeProvider>
    </AppContext.Provider>
  );
};

export default AppContainer;
