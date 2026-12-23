"use client";

import { useCallback, useRef, useState } from "react";
import { BatchActivationCard } from "./batch-activation-card";
import { CardInspectorCard, type AwardSlotMeta } from "./card-inspector-card";

export function CardsAdminControl() {

  const [selectedSerial, setSelectedSerial] = useState<string | null>(null);
  const [activeInspectedSerial, setActiveInspectedSerial] = useState<string | null>(null);
  const [awards, setAwards] = useState<AwardSlotMeta[] | undefined>(undefined);

  const [batchRefreshKey, setBatchRefreshKey] = useState(0);

  const inspectorRef = useRef<HTMLElement>(null);

  // On one-column screens the inspector sits above the batch list, so bring it into view.
  const handleCardSelect = useCallback((serial: string) => {

    setSelectedSerial(serial);
    setActiveInspectedSerial(serial);
    const inspector = inspectorRef.current;
    if (inspector && inspector.getBoundingClientRect().top < 0) {
      inspector.scrollIntoView({ block: "start" });
      inspector.focus({ preventScroll: true });
    }
  }, []);

  const handleClearSelectedSerial = useCallback(() => {

    setSelectedSerial(null);
  }, []);

  const handleCardInspected = useCallback((serial: string) => {

    setActiveInspectedSerial(serial);
  }, []);

  const handleStatusChanged = useCallback(() => {

    setBatchRefreshKey((key) => key + 1);
  }, []);

  const handleAwardsLoaded = useCallback((loadedAwards: AwardSlotMeta[]) => {

    if (loadedAwards.length > 0) {
      setAwards(loadedAwards);
    }
  }, []);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start w-full">
      {/* Right Column: Individual Card Inspection & 1-Card Print Preview */}
      <section ref={inspectorRef} tabIndex={-1} aria-label="Card inspector" className="w-full scroll-mt-20 focus:outline-none lg:col-span-7">
        <CardInspectorCard
          selectedSerial={selectedSerial}
          onClearSelectedSerial={handleClearSelectedSerial}
          onCardInspected={handleCardInspected}
          onStatusChanged={handleStatusChanged}
          defaultAwards={awards}
        />
      </section>
      {/* Left Column: Generated Print Batches Directory */}
      <section aria-label="Print Batches Directory Control" className="w-full lg:col-span-5">
        <BatchActivationCard
          onCardSelect={handleCardSelect}
          selectedSerial={activeInspectedSerial}
          refreshKey={batchRefreshKey}
          onAwardsLoaded={handleAwardsLoaded}
        />
      </section>


    </div>
  );
}
