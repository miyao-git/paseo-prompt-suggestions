import { type PluginSurfaceProps, type SettingsState, useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
} from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Text } from "react-native";
import { listGatewayModels } from "../shared/rpc";
import { suggestionSettings } from "../shared/settings";
import { type TextKey, useText } from "./i18n";

type ReadySettings = Extract<SettingsState<typeof suggestionSettings.schema>, { status: "ready" }>;

interface Option {
  label: string;
  value: string;
}

interface TextOption {
  label: TextKey;
  value: string;
}

const EVERY_AGENT = "every";

// Other values are provider IDs; every agent is stored as an empty list.
const agentOptions: TextOption[] = [
  { label: "settings.allAgents", value: EVERY_AGENT },
  { label: "settings.claudeOnly", value: "claude" },
];

const NO_FALLBACK = "";

interface ModelList {
  options: Option[];
  error: string | null;
  refresh(): void;
}

/** Models the gateway lists, read through the daemon, which can reach a gateway on its host. */
function useGatewayModels(gatewayUrl: string, apiKey: string): ModelList {
  const list = useRpc(listGatewayModels);
  const [options, setOptions] = useState<Option[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    list({}).then(
      (result) => {
        if (!active) return;
        setOptions(result.models.map((model) => ({ label: model.label, value: model.id })));
        setError(result.error);
      },
      (failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [list, gatewayUrl, apiKey, attempt]);
  const refresh = useCallback(() => setAttempt((value) => value + 1), []);
  return { options, error, refresh };
}

/** The saved model stays choosable when the gateway no longer lists it or cannot be reached. */
function withCurrent(options: Option[], value: string, label = value): Option[] {
  return options.some((option) => option.value === value) ? options : [{ label, value }, ...options];
}

export function SuggestionSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(suggestionSettings);
  const t = useText();
  const style = useMemo(() => ({ color: theme.colors.foreground }), [theme]);
  if (settings.status === "loading") return <Text style={style}>{t("settings.loading")}</Text>;
  if (settings.status !== "ready") {
    return (
      <SettingsSection title={t("settings.section")}>
        <Text style={style}>{settings.error}</Text>
        <SettingsAction
          label={t("settings.tryAgain")}
          actionLabel={t("settings.reload")}
          onPress={settings.reload}
        />
        {settings.status === "invalid" ? (
          <SettingsAction
            label={t("settings.restoreDefaults")}
            actionLabel={t("settings.reset")}
            onPress={settings.reset}
          />
        ) : null}
      </SettingsSection>
    );
  }
  return <SettingsForm settings={settings} style={style} />;
}

function SettingsForm({ settings, style }: { settings: ReadySettings; style: { color: string } }) {
  const t = useText();
  const { providers, gatewayUrl, apiKey, model, fallbackModel } = settings.values;
  const models = useGatewayModels(gatewayUrl, apiKey);
  const [urlDraft, setUrlDraft] = useState(gatewayUrl);
  const [keyDraft, setKeyDraft] = useState(apiKey);
  const agentChoices = useMemo(
    () => agentOptions.map((option) => ({ ...option, label: t(option.label) })),
    [t],
  );
  const save = useCallback(
    (changes: Partial<typeof settings.values>) => {
      void settings.save({ ...settings.values, ...changes }, settings.revision);
    },
    [settings],
  );
  const changeAgents = useCallback(
    (agents: string) => save({ providers: agents === EVERY_AGENT ? [] : [agents] }),
    [save],
  );
  const modelChoices = useMemo(() => withCurrent(models.options, model), [models.options, model]);
  const fallbackChoices = useMemo(
    () => [
      { label: t("settings.noFallback"), value: NO_FALLBACK },
      ...withCurrent(models.options, fallbackModel).filter((option) => option.value !== NO_FALLBACK),
    ],
    [models.options, fallbackModel, t],
  );
  const saveGateway = useCallback(() => {
    const changes = { gatewayUrl: urlDraft.trim(), apiKey: keyDraft.trim() };
    if (changes.gatewayUrl === gatewayUrl && changes.apiKey === apiKey) models.refresh();
    else save(changes);
  }, [urlDraft, keyDraft, gatewayUrl, apiKey, models, save]);
  return (
    <SettingsSection title={t("settings.section")}>
      <SettingsCard>
        <SettingsSelect
          label={t("settings.suggestFor")}
          hint={t("settings.suggestForHint")}
          // A list saved by an earlier build shows as is until another option is chosen.
          value={providers.length === 0 ? EVERY_AGENT : providers.join(", ")}
          options={agentChoices}
          disabled={settings.saving}
          onValueChange={changeAgents}
        />
        <SettingsInput
          label={t("settings.gateway")}
          hint={t("settings.gatewayHint")}
          initialValue={gatewayUrl}
          placeholder="http://127.0.0.1:3425/v1"
          disabled={settings.saving}
          onChangeText={setUrlDraft}
          error={models.error}
        />
        <SettingsInput
          label={t("settings.apiKey")}
          hint={t("settings.apiKeyHint")}
          initialValue={apiKey}
          secureTextEntry
          disabled={settings.saving}
          onChangeText={setKeyDraft}
        />
        <SettingsAction
          label={t("settings.gatewayApply")}
          actionLabel={t("settings.gatewayApplyAction")}
          disabled={settings.saving}
          onPress={saveGateway}
        />
        <SettingsSelect
          label={t("settings.model")}
          hint={t("settings.modelHint")}
          value={model}
          options={modelChoices}
          disabled={settings.saving}
          onValueChange={(value) => save({ model: value })}
        />
        <SettingsSelect
          label={t("settings.fallbackModel")}
          hint={t("settings.fallbackModelHint")}
          value={fallbackModel}
          options={fallbackChoices}
          disabled={settings.saving}
          onValueChange={(value) => save({ fallbackModel: value })}
        />
      </SettingsCard>
      {settings.saveError ? (
        <Text accessibilityRole="alert" style={style}>
          {settings.saveError}
        </Text>
      ) : null}
    </SettingsSection>
  );
}
