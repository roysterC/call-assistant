"use client";

/**
 * The salon's address in Settings › Salon: street, town and postcode, each in
 * its own box (src/lib/salon-address.ts). What is missing or wrong is said
 * once they have left the boxes, not while they type.
 */

import { Input } from "@/components/ui/input";
import { useT } from "@/components/providers/language-provider";
import { ADDRESS_MAX, tidyPostcode, type AddressProblem, type SalonAddress } from "@/lib/salon-address";
import { cn } from "@/lib/utils";

/** Each box, and how a browser knows what to fill it with. */
const BOX = {
  street: "address-line1",
  town: "address-level2",
  postcode: "postal-code",
} as const;

export function AddressFields({
  value,
  onChange,
  problem,
  onLeave,
}: {
  value: SalonAddress;
  onChange: (next: SalonAddress) => void;
  /** What to say is wrong, once it is time to say it. */
  problem: AddressProblem | null;
  /** They moved on to something other than these boxes. */
  onLeave: () => void;
}) {
  const { t } = useT();
  const wrongTown = problem === "town";
  const wrongPostcode = problem !== null && !wrongTown;
  const box = (key: keyof typeof BOX, bad = false) => (
    <label className="block min-w-0 space-y-1.5">
      <span className="block text-sm font-medium">{t(`settings.address.${key}`)}</span>
      <Input
        value={value[key]}
        maxLength={ADDRESS_MAX[key]}
        autoComplete={BOX[key]}
        autoCapitalize={key === "postcode" ? "characters" : "words"}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? "address-problem" : undefined}
        className="phone:h-11"
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        onBlur={
          key === "postcode"
            ? () => {
                const tidy = tidyPostcode(value.postcode);
                if (tidy !== value.postcode) onChange({ ...value, postcode: tidy });
              }
            : undefined
        }
      />
    </label>
  );

  return (
    <div
      className="space-y-4"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onLeave();
      }}
    >
      {box("street")}
      <div className="space-y-1.5">
        <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3">
          {box("town", wrongTown)}
          {box("postcode", wrongPostcode)}
        </div>
        {problem && (
          <p id="address-problem" className={cn("text-xs font-semibold text-red-700", !wrongTown && "text-right")}>
            {t(`settings.address.problem.${problem}`)}
          </p>
        )}
      </div>
    </div>
  );
}
