/** Test-only: NHTSA's client, answering from a table the test fills. A VIN not in the table is a 2020 Camry; "down" never answers. */
export type Answer = { year: number; make: string; model: string } | "down";
export const table = new Map<string, Answer>();
const decode = (vin: string) => {
  const a = table.get(vin) ?? { year: 2020, make: "Toyota", model: "Camry" };
  if (a === "down") throw new Error("NHTSA didn't answer");
  return {
    vin, year: a.year, make: a.make.toUpperCase(), model: a.model, trim: null, body: null, driveType: null, transmission: null, transmissionKind: "unknown" as const, fuel: null, curbWeightLb: null,
    displacementL: null, cylinders: null, electrification: null, errorCode: "0", errorText: "", clean: true,
  };
};
export const decodeVin = async (vin: string) => decode(vin);
export const decodeVinBatch = async (vins: string[]) => Object.fromEntries(vins.filter((v) => table.get(v) !== "down").map((v) => [v, decode(v)]));
export const getRecalls = async () => [];
export const getSafetyRatings = async () => [];
export const getComplaintSummary = async () => ({ total: 0, crashes: 0, fires: 0 });
