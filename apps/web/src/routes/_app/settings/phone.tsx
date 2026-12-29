import { convexQuery, useConvexMutation } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { SmartPhone01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useAction } from "convex/react";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { SETTINGS_HOME } from "#/components/settings/settings-nav.tsx";
import {
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { pairingUrl } from "#/lib/phone.ts";
import { seo } from "#/lib/seo.ts";
import { formatAgoAt } from "#/lib/threads.ts";

// Settings > Phone (desktop app): pair a phone with a QR code, see paired
// phones and remove them. The host's phone gateway serves them
// (apps/desktop/host/src/phone-gateway.ts; design: convex/phoneModel.ts).

export const Route = createFileRoute("/_app/settings/phone")({
  // Phones pair with the desktop app; the web has nothing to pair.
  beforeLoad: () => {
    if (!IS_DESKTOP) {
      throw redirect({ to: SETTINGS_HOME });
    }
  },
  head: () => ({ meta: seo({ title: "Phone" }) }),
  component: PhonePage,
});

const statusQuery = convexQuery(api.phone.status, {});
const QR_SIZE = 208;
const TICK_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;

type Status = NonNullable<typeof api.phone.status._returnType>;
type Gateway = NonNullable<Status["gateway"]>;

interface Pairing {
  expiresAt: number;
  /** Devices already paired when the code was made (a new one closes it). */
  known: Set<string>;
  token: string;
}

const useNow = (active: boolean) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [active]);
  return now;
};

const countdown = (ms: number): string => {
  const seconds = Math.max(0, Math.ceil(ms / MS_PER_SECOND));
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  return `${minutes}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}`;
};

const addressLabel = (kind: Gateway["addresses"][number]["kind"]) =>
  kind === "tailnet" ? "Tailscale, works away from home" : "Same Wi-Fi";

interface AddressButtonProps {
  index: number;
  kind: Gateway["addresses"][number]["kind"];
  onChoose: (index: number) => void;
  selected: boolean;
}

const AddressButton = ({
  index,
  kind,
  onChoose,
  selected,
}: AddressButtonProps) => {
  const choose = useCallback(() => onChoose(index), [index, onChoose]);
  return (
    <Button
      aria-pressed={selected}
      onClick={choose}
      size="sm"
      variant={selected ? "secondary" : "ghost"}
    >
      {addressLabel(kind)}
    </Button>
  );
};

interface PairingCardProps {
  gateway: Gateway;
  onCancel: () => void;
  pairing: Pairing;
}

const PairingCard = ({ gateway, pairing, onCancel }: PairingCardProps) => {
  const [chosen, setChosen] = useState(0);
  const now = useNow(true);
  const address = gateway.addresses[chosen] ?? gateway.addresses[0];
  if (!address) {
    return null;
  }
  const url = pairingUrl(address.address, gateway.port, pairing.token);
  const left = pairing.expiresAt - now;
  if (left <= 0) {
    return (
      <div className="flex flex-col items-start gap-3 py-4">
        <p className="text-fg-2 text-base">
          That code ran out. Make a new one when your phone is ready.
        </p>
      </div>
    );
  }
  return (
    <div
      className="flex flex-col gap-4 py-4 sm:flex-row sm:items-start"
      data-pairing=""
    >
      <div className="rounded-xl border bg-white p-3">
        <QRCodeSVG
          aria-label="Pairing code for your phone"
          role="img"
          size={QR_SIZE}
          value={url}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
        <p className="text-base font-medium">
          Open your phone's camera and point it at the code.
        </p>
        <ol className="text-fg-2 list-decimal space-y-1 pl-5">
          <li>Tap the link that appears.</li>
          <li>
            Your phone says the connection isn't private: Handoff makes its own
            certificate. Check the fingerprint below, then continue.
          </li>
          <li>Handoff opens, signed in. Add it to your home screen.</li>
        </ol>
        {gateway.addresses.length > 1 ? (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {gateway.addresses.map((entry, index) => (
              <AddressButton
                index={index}
                key={entry.address}
                kind={entry.kind}
                onChoose={setChosen}
                selected={index === chosen}
              />
            ))}
          </div>
        ) : null}
        <p className="text-fg-3 font-mono text-xs break-all" data-selectable="">
          <span className="sr-only">Pairing link: </span>
          <a data-pairing-url={url} href={url}>
            {`https://${address.address}:${gateway.port}`}
          </a>
        </p>
        <p className="text-fg-3 text-xs">
          Fingerprint{" "}
          <span className="font-mono break-all" data-selectable="">
            {gateway.fingerprint}
          </span>
        </p>
        <div className="flex items-center gap-3 pt-1">
          <Button onClick={onCancel} size="sm" variant="secondary">
            Cancel
          </Button>
          <span className="text-fg-3 text-xs">
            Works once, for {countdown(left)}
          </span>
        </div>
      </div>
    </div>
  );
};

interface DeviceRowProps {
  device: Status["devices"][number];
  now: number;
}

const DeviceRow = ({ device, now }: DeviceRowProps) => {
  const remove = useConvexMutation(api.phone.removeDevice);
  const [busy, setBusy] = useState(false);
  const onRemove = async () => {
    setBusy(true);
    try {
      await remove({ deviceId: device.id as Id<"phoneDevices"> });
      toast.success(`${device.name} removed. It can't open Handoff anymore.`);
    } catch {
      toast.error(`Couldn't remove ${device.name}. Try again.`);
      setBusy(false);
    }
  };
  const used = device.lastSeenAt
    ? `last used ${formatAgoAt(device.lastSeenAt, now).toLowerCase()}`
    : "not used yet";
  return (
    <SettingsRow
      description={`Paired ${formatAgoAt(device.pairedAt, now).toLowerCase()} · ${used}`}
      title={
        <span className="inline-flex items-center gap-2">
          <Icon className="text-fg-3 size-4" icon={SmartPhone01Icon} />
          {device.name}
        </span>
      }
    >
      <Button
        aria-label={`Remove ${device.name}`}
        disabled={busy}
        onClick={onRemove}
        size="sm"
        variant="secondary"
      >
        Remove
      </Button>
    </SettingsRow>
  );
};

function PhonePage() {
  const { data: status } = useQuery(statusQuery);
  const startPairing = useAction(api.phone.startPairing);
  const cancelPairing = useConvexMutation(api.phone.cancelPairing);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [starting, setStarting] = useState(false);
  const now = useNow(false);
  const gateway = status?.gateway ?? null;
  const devices = status?.devices ?? [];
  const announced = useRef<string | null>(null);

  // A phone that redeemed the code shows up in the list: close the code.
  const newDevice = pairing
    ? devices.find((device) => !pairing.known.has(device.id))
    : undefined;
  useEffect(() => {
    if (newDevice && announced.current !== newDevice.id) {
      announced.current = newDevice.id;
      setPairing(null);
      toast.success(`${newDevice.name} is paired.`);
    }
  }, [newDevice]);

  const onPair = useCallback(async () => {
    setStarting(true);
    try {
      const { token, expiresAt } = await startPairing({});
      setPairing({
        token,
        expiresAt,
        known: new Set(devices.map((device) => device.id)),
      });
    } catch {
      toast.error("Couldn't make a pairing code. Try again.");
    } finally {
      setStarting(false);
    }
  }, [devices, startPairing]);
  const onCancel = useCallback(() => {
    setPairing(null);
    cancelPairing({}).catch(() => undefined);
  }, [cancelPairing]);
  const reachable = (gateway?.addresses.length ?? 0) > 0;
  let pairBody = (
    <SettingsRow
      description="Your phone and this computer need to be on the same Wi-Fi. Only phones you pair can open Handoff."
      title="Pair a phone"
    >
      <Button disabled={starting || !reachable} onClick={onPair}>
        <Icon icon={SmartPhone01Icon} />
        Pair a phone
      </Button>
    </SettingsRow>
  );
  if (pairing && gateway) {
    pairBody = (
      <PairingCard gateway={gateway} onCancel={onCancel} pairing={pairing} />
    );
  }
  return (
    <SettingsPage
      description="Chat with your agents, say yes or no to what they ask and open your apps from your phone, while this computer does the work."
      title="Phone"
    >
      <SettingsSection title="Pair">
        {pairBody}
        {gateway && !reachable ? (
          <SettingsNote className="my-3">
            This computer isn't on a network right now. Connect it to Wi-Fi to
            pair a phone.
          </SettingsNote>
        ) : null}
      </SettingsSection>
      <SettingsSection
        description="A removed phone is shut out at once and needs a new code to come back."
        title="Paired phones"
      >
        {devices.length > 0 ? (
          <ul aria-label="Paired phones">
            {devices.map((device) => (
              <li key={device.id}>
                <DeviceRow device={device} now={now} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-2 py-3.5 text-sm">No phones yet.</p>
        )}
      </SettingsSection>
      <SettingsSection title="Away from home">
        <p className="text-fg-2 py-3.5 text-sm">
          Your phone reaches this computer over your Wi-Fi. To use it from
          anywhere, install Tailscale on this computer and on your phone and
          sign in to both: its address then shows up when you pair. Handoff
          never opens your computer to the internet.
        </p>
      </SettingsSection>
    </SettingsPage>
  );
}
