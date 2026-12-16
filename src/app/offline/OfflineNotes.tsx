"use client";

import { useEffect, useState } from "react";
import { WalkAround } from "@/components/analyzer/WalkAround";
import { loadAtCar, type AtCarSaved } from "@/lib/assistant/store";
import { BRAND_NAME, titleHits } from "@/lib/title-read";
import { matchVins, VIN_PLACE } from "@/lib/vin-read";
import { keptWalks, saveWalk, walkHits, type WalkMarks } from "@/lib/walk";

type Car = ReturnType<typeof keptWalks>[number] & { atCar: AtCarSaved };

/** The cars with at-the-car notes on this phone: the walk-around (still usable), the VINs read and the title. */
export function OfflineNotes() {
  const [cars, setCars] = useState<Car[] | null>(null);
  useEffect(() => {
    // Read once the page is open (the saved page holds nothing personal).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCars(keptWalks().map((c) => ({ ...c, atCar: loadAtCar(c.key) })));
  }, []);

  if (cars === null) return <p className="text-muted">Reading this phone&apos;s notes…</p>;
  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Try again</button>
        <span className="text-sm text-muted">Tries the page again once there&apos;s signal.</span>
      </div>
      {!cars.length && (
        <p className="max-w-2xl">
          Nothing is kept on this phone yet. While you have signal, open the car&apos;s result and its <strong>At the car</strong> tab: what you mark there is
          kept here for a week.
        </p>
      )}
      {cars.map((c) => <CarNotes key={c.key} car={c} />)}
    </div>
  );
}

function CarNotes({ car }: { car: Car }) {
  const [marks, setMarks] = useState<WalkMarks>(car.marks);
  const onMarks = (m: WalkMarks) => {
    setMarks(m);
    saveWalk(car.key, m, { name: car.name, items: car.items });
  };
  const vins = Object.entries(car.atCar.vins).filter((e): e is [keyof typeof VIN_PLACE, string] => !!e[1]);
  const vinHits = matchVins(car.atCar.vins);
  const title = car.atCar.title ?? null;
  const tHits = titleHits(title, car.atCar.seller ?? "");
  return (
    <section className="border-t border-border pt-6">
      <h2 className="text-xl font-semibold">{car.name}</h2>
      {(vins.length > 0 || title) && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {vins.map(([place, vin]) => (
            <div key={place} className="contents">
              <dt className="text-muted">VIN on the {VIN_PLACE[place]}</dt>
              <dd className="nums">{vin}</dd>
            </div>
          ))}
          {title && (
            <>
              <dt className="text-muted">Title brand</dt>
              <dd>{title.brands.length ? <strong className="text-bad">{title.brands.map((b) => BRAND_NAME[b]).join(", ")}</strong> : title.brandsNone ? "The brand box reads NONE" : "No brand read"}</dd>
              <dt className="text-muted">Lender</dt>
              <dd>{title.lienHolder ?? (title.lienNone ? "None" : "None read")}</dd>
            </>
          )}
        </dl>
      )}
      {[...vinHits, ...tHits].map((h) => (
        <p key={h.id} className={`mt-3 rounded-md px-3 py-2 text-sm ${h.action === "hide" ? "bg-bad-soft text-bad" : h.action === "flag" ? "bg-warn-soft text-warn" : "bg-good-soft text-good"}`}>
          <strong>{h.title}.</strong> {h.reason}
        </p>
      ))}
      <div className="mt-6">
        <WalkAround items={car.items} marks={marks} onMarks={onMarks} hits={walkHits(car.items, marks)} carKey={car.key} carName={car.name} />
      </div>
    </section>
  );
}
