"use client";

/**
 * Settings › Deposits: whether the salon asks for money ahead of a visit,
 * how much, for what and of whom, and what a late cancellation means. The
 * salon's own choice: off until the owner has linked a Stripe account
 * (src/lib/deposits/connect.ts) and switched it on.
 *
 * The rules are src/lib/deposits/rules.ts; what a client reads before
 * paying is shown at the bottom, from the same words.
 */

import { useCallback, useEffect, useId, useState } from "react";
import { Check, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SettingsSection } from "@/components/settings/settings-section";
import { MoneyBox } from "@/components/settings/services-editor";
import { useT } from "@/components/providers/language-provider";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { apiFetch } from "@/lib/api-fetch";
import type { Catalogue, CatalogueService } from "@/lib/catalogue";
import {
  DEPOSIT_APPLIES,
  DEPOSIT_LATE,
  DEPOSIT_TYPES,
  DEPOSIT_WHO,
  depositFor,
  PAY_WITHIN_CHOICES,
  policyLines,
  POLICY_TEXT_MAX,
  REFUND_HOURS_CHOICES,
  type ConnectStatus,
  type DepositSettings,
} from "@/lib/deposits/rules";
import { formatMoneyShort } from "@/lib/money";
import { cn } from "@/lib/utils";

const SELECT = "h-9 max-w-full rounded-lg border bg-background px-2 text-sm phone:h-11 phone:text-base";

export function DepositsSettings({
  value,
  onChange,
  catalogue,
  onServiceRule,
}: {
  value: DepositSettings;
  onChange: (next: DepositSettings) => void;
  catalogue: Catalogue;
  /** A service ticked or unticked in "the ones I choose". */
  onServiceRule: (id: string, rule: "always" | "salon") => void;
}) {
  const { t } = useT();
  const [status, setStatus] = useState<ConnectStatus | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    apiFetch("/api/deposits/connect")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { status: ConnectStatus | null }) => {
        setStatus(d.status);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  // Back from Stripe's form: the address is tidied, the answer is in `status`.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("stripe")) {
      window.history.replaceState(null, "", `${window.location.pathname}#deposits`);
    }
  }, []);

  const set = (patch: Partial<DepositSettings>) => onChange({ ...value, ...patch });
  const ready = status === "active";
  return (
    <>
      <StripeAccount status={status} failed={failed} onRetry={load} />
      <SettingsSection
        id="deposit-rules"
        title={<span id="deposits-title">{t("dep.title")}</span>}
        description={t("dep.about")}
        actions={
          // Off can always be chosen; on waits for somewhere to pay the money to.
          <Switch
            checked={value.depositsEnabled}
            onChange={(depositsEnabled) => set({ depositsEnabled })}
            labelledBy="deposits-title"
            disabled={!ready && !value.depositsEnabled}
          />
        }
      >
        {value.depositsEnabled ? (
          <div className="space-y-6">
            {status !== undefined && !ready && (
              <p role="status" className="rounded-lg bg-papaya-whip-700 px-3 py-2 text-papaya-whip-100">
                {t("dep.waiting")}
              </p>
            )}
            <Choice
              label={t("dep.typeLabel")}
              value={value.depositType}
              options={DEPOSIT_TYPES.map((k) => [k, t(`dep.type.${k}`)])}
              onChange={(depositType) => set({ depositType })}
              hint={t(`dep.typeHint.${value.depositType}`)}
            />
            <Amount value={value} set={set} />
            <WhichServices value={value} set={set} catalogue={catalogue} onServiceRule={onServiceRule} />
            <Choice
              label={t(value.depositType === "card" ? "dep.whoLabelCard" : "dep.whoLabel")}
              value={value.depositWho}
              options={DEPOSIT_WHO.map((w) => [w, t(`dep.who.${w}`)])}
              onChange={(depositWho) => set({ depositWho })}
              hint={t("dep.whoHint")}
            />
            <Cancelling value={value} set={set} />
            <Shown value={value} />
          </div>
        ) : (
          <p className="text-muted-foreground">{t(ready ? "dep.off" : "dep.offNeedsStripe")}</p>
        )}
      </SettingsSection>
    </>
  );
}

/** Where the salon's Stripe account stands, and the button to its form. */
function StripeAccount({ status, failed, onRetry }: { status: ConnectStatus | null | undefined; failed: boolean; onRetry: () => void }) {
  const { t } = useT();
  const { notify } = useDialogs();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const res = await apiFetch("/api/deposits/connect", { method: "POST" });
      const d = (await res.json()) as { url?: string };
      if (!res.ok || !d.url) throw new Error();
      window.location.href = d.url;
    } catch {
      notify(t("dep.stripeFailed"));
      setBusy(false);
    }
  };
  return (
    <SettingsSection id="deposit-stripe" title={t("dep.stripe")} description={t("dep.stripeAbout")}>
      {failed ? (
        <div className="flex flex-wrap items-center gap-3">
          <p>{t("dep.stripeFailed")}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("dep.tryAgain")}
          </Button>
        </div>
      ) : status === undefined ? (
        <p className="text-muted-foreground">{t("common.loading")}</p>
      ) : status === "active" ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="flex items-center gap-2 font-semibold text-tea-green-200">
            <Check className="h-4 w-4" aria-hidden="true" />
            {t("dep.connected")}
          </p>
          <a
            href="https://dashboard.stripe.com/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 font-semibold text-primary underline-offset-4 hover:underline phone:min-h-11"
          >
            {t("dep.dashboard")}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p>{t(status === "restricted" ? "dep.restricted" : status === "pending" ? "dep.pending" : "dep.none")}</p>
          <Button onClick={go} disabled={busy} className="phone:h-11">
            {t(status === null ? "dep.connect" : "dep.finish")}
          </Button>
        </div>
      )}
    </SettingsSection>
  );
}

function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (next: T) => void;
  hint?: string;
}) {
  return (
    <label className="flex flex-col items-start gap-1.5">
      <span className="font-medium">{label}</span>
      <select value={value} onChange={(e) => onChange(options.find(([v]) => String(v) === e.target.value)![0])} className={SELECT}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

type Part = { value: DepositSettings; set: (patch: Partial<DepositSettings>) => void };

/** A share of the price, or a flat amount. */
function Amount({ value, set }: Part) {
  const { t } = useT();
  const name = useId();
  const radio = (mode: DepositSettings["depositMode"]) => (
    <input
      type="radio"
      name={name}
      checked={value.depositMode === mode}
      onChange={() => set({ depositMode: mode })}
      aria-label={t(`dep.mode.${mode}`)}
      className="h-4 w-4 accent-primary"
    />
  );
  return (
    <fieldset className="space-y-2.5">
      <legend className="mb-1.5 font-medium">{t(value.depositType === "card" ? "dep.howMuchCard" : "dep.howMuch")}</legend>
      <div className="flex min-h-9 items-center gap-2.5">
        {radio("percent")}
        <PercentBox value={value.depositPercent} onChange={(depositPercent) => set({ depositPercent, depositMode: "percent" })} />
        <span>{t("dep.ofPrice")}</span>
      </div>
      <div className="flex min-h-9 items-center gap-2.5">
        {radio("fixed")}
        <span className="w-28">
          <MoneyBox
            minor={value.depositFixedMinor}
            onChange={(minor) => minor !== null && set({ depositFixedMinor: minor, depositMode: "fixed" })}
            label={t("dep.mode.fixed")}
          />
        </span>
        <span>{t("dep.aVisit")}</span>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(value.depositMode === "percent" ? "dep.percentHint" : "dep.fixedHint", { amount: formatMoneyShort(value.depositFixedMinor) })}
      </p>
    </fieldset>
  );
}

function PercentBox({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const { t } = useT();
  const [text, setText] = useState(String(value));
  // Changed from outside (Discard): shown, unless it is just what is being typed.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (Number(text) !== value) setText(String(value));
  }
  return (
    <span className="relative block w-20">
      <input
        inputMode="numeric"
        value={text}
        aria-label={t("dep.mode.percent")}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() && Number.isInteger(n) && n >= 1 && n <= 100) onChange(n);
        }}
        // Left empty or impossible: back to what is set.
        onBlur={() => setText(String(value))}
        className="h-11 w-full rounded-[10px] border-[1.5px] border-tea-green-600 bg-card px-2.5 pr-7 text-base tabular-nums md:text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">%</span>
    </span>
  );
}

function WhichServices({
  value,
  set,
  catalogue,
  onServiceRule,
}: Part & { catalogue: Catalogue; onServiceRule: (id: string, rule: "always" | "salon") => void }) {
  const { t } = useT();
  const named = catalogue.services.filter((s) => s.name.trim());
  const groups = [...catalogue.categories.map((c) => ({ id: c.id as string | null, name: c.name })), { id: null, name: t("catalogue.noCategory") }]
    .map((g) => ({ ...g, services: named.filter((s) => s.categoryId === g.id) }))
    .filter((g) => g.services.length > 0);
  const asks = (s: CatalogueService) => s.depositRule === "always" || s.depositRule === "fixed";
  const none = value.depositAppliesTo === "chosen" && !named.some(asks);
  return (
    <div className="space-y-3">
      <Choice
        label={t("dep.whichLabel")}
        value={value.depositAppliesTo}
        options={DEPOSIT_APPLIES.map((a) => [a, t(`dep.which.${a}`)])}
        onChange={(depositAppliesTo) =>
          set({ depositAppliesTo, ...(depositAppliesTo === "over_price" && value.depositOverPriceMinor === null ? { depositOverPriceMinor: 5000 } : {}) })
        }
      />
      {value.depositAppliesTo === "over_price" && (
        <div className="flex items-center gap-2.5">
          <span className="w-28">
            <MoneyBox
              minor={value.depositOverPriceMinor}
              // Emptied to be typed again: the last price stands until then.
              onChange={(minor) => minor !== null && set({ depositOverPriceMinor: minor })}
              label={t("dep.overPrice")}
            />
          </span>
          <span>{t("dep.orMore")}</span>
        </div>
      )}
      {value.depositAppliesTo === "chosen" ? (
        <>
          {none && (
            <p role="status" className="rounded-lg bg-papaya-whip-700 px-3 py-2 text-papaya-whip-100">
              {t("dep.noneChosen")}
            </p>
          )}
          <div className="max-h-96 overflow-y-auto rounded-[14px] border bg-card">
            {groups.map((g) => (
              <fieldset key={g.id ?? "none"} className="border-t border-border/70 px-4 py-2.5 first:border-t-0">
                <legend className="float-left w-full pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.name}</legend>
                {g.services.map((s) => (
                  <label key={s.id} className="flex min-h-9 w-full cursor-pointer items-center gap-3 phone:min-h-11">
                    <input
                      type="checkbox"
                      checked={asks(s)}
                      onChange={(e) => onServiceRule(s.id, e.target.checked ? "always" : "salon")}
                      className="h-4 w-4 accent-primary"
                    />
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    <span className={cn("tabular-nums", asks(s) ? "font-semibold" : "text-muted-foreground")}>
                      {asks(s) ? t(value.depositType === "card" ? "dep.forThisCard" : "dep.forThis", { amount: formatMoneyShort(depositFor(value, [s])) }) : s.priceMinor === null ? "" : formatMoneyShort(s.priceMinor)}
                    </span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t("dep.chosenHint")}</p>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t("dep.exceptHint")}</p>
      )}
    </div>
  );
}

function Cancelling({ value, set }: Part) {
  const { t } = useT();
  const card = value.depositType === "card";
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <Choice
        label={t(card ? "dep.payWithinLabelCard" : "dep.payWithinLabel")}
        value={value.depositPayWithinMinutes}
        options={PAY_WITHIN_CHOICES.map((m) => [m, t(`dep.payWithin.${m}`)])}
        onChange={(depositPayWithinMinutes) => set({ depositPayWithinMinutes })}
        hint={t(card ? "dep.payWithinHintCard" : "dep.payWithinHint")}
      />
      <Choice
        label={t(card ? "dep.refundLabelCard" : "dep.refundLabel")}
        value={value.depositRefundHours}
        options={REFUND_HOURS_CHOICES.map((h) => [h, t("dep.refundHours", { n: h })])}
        onChange={(depositRefundHours) => set({ depositRefundHours })}
        hint={t(card ? "dep.refundHintCard" : "dep.refundHint")}
      />
      {!card && (
        <Choice
          label={t("dep.lateLabel")}
          value={value.depositLateAction}
          options={DEPOSIT_LATE.map((a) => [a, t(`dep.late.${a}`)])}
          onChange={(depositLateAction) => set({ depositLateAction })}
        />
      )}
      <label className="flex flex-col gap-1.5 md:col-span-2">
        <span className="font-medium">{t("dep.words")}</span>
        <Textarea
          rows={2}
          maxLength={POLICY_TEXT_MAX}
          value={value.depositPolicyText ?? ""}
          placeholder={t("dep.wordsExample")}
          onChange={(e) => set({ depositPolicyText: e.target.value || null })}
        />
      </label>
    </div>
  );
}

/** The terms as a client reads them, for a visit next week. */
function Shown({ value }: { value: DepositSettings }) {
  const { t } = useT();
  // Far enough off that every choice of notice is still to come.
  const [now] = useState(() => new Date());
  const visit = new Date(now.getTime() + 14 * 24 * 60 * 60_000);
  const lines = policyLines(
    { kind: value.depositType, refundHours: value.depositRefundHours, lateAction: value.depositLateAction, policyText: null },
    visit,
    now,
    // As for a £100 visit, where it is a share of the price.
    depositFor({ ...value, depositAppliesTo: "all" }, [{ priceMinor: 10_000 }])
  );
  return (
    <div className="space-y-1.5">
      <p className="font-medium">{t(value.depositType === "card" && value.depositMode === "percent" ? "dep.shownCard" : "dep.shown")}</p>
      <ul className="space-y-1 rounded-[14px] bg-muted px-4 py-3 text-muted-foreground" lang="en">
        {[...lines, ...(value.depositPolicyText?.trim() ? [value.depositPolicyText.trim()] : [])].map((l) => (
          <li key={l} className="whitespace-pre-line">
            {l}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t(value.depositType === "card" ? "dep.legalCard" : "dep.legal")}</p>
    </div>
  );
}
