/** Test-only: a Carfax report's text as copied from its page. The car, VIN and places are made up; the layout is real. */
export const REPORT_VIN = "4T1BD1FKXDU000013";
export const carfaxText = (o: { vin?: string; damageBrands?: string; odometerBrands?: string; totalLoss?: string; perYear?: string; asOf?: string } = {}) => `This report provided free of charge by:
Example Motors
2013 Toyota Camry Hybrid XLE
This CARFAX Vehicle History Report is based only on information supplied to CARFAX and available as of ${o.asOf ?? "12/26/26"} at 9:05:00 AM (CST). Other information about this vehicle, including
problems, may not have been reported to CARFAX.
204,118 mi | VIN: ${o.vin ?? REPORT_VIN}
28 Service History Records
CARFAX 1-Owner Vehicle
Personal Vehicle
NO ACCIDENTS REPORTED
No Accidents or Damage Reported to CARFAX
Total Loss
${o.totalLoss ?? "No total loss reported to CARFAX. No Issues Reported"}
Structural Damage
No structural damage reported to CARFAX.
Odometer Check
No indication of an odometer rollback.
Accident / Damage
No accidents or damage reported to CARFAX. No Issues Reported
Title History
Owner 1
Damage Brands
Salvage | Junk | Rebuilt | Fire | Flood | Hail | Lemon
${o.damageBrands ?? "Guaranteed\nNo Problem"}
Odometer Brands
Not Actual Mileage | Exceeds Mechanical Limits
${o.odometerBrands ?? "Guaranteed\nNo Problem"}
Detailed History
Owner 1
Purchased: 2014
Personal Vehicle
${o.perYear ?? "15,999"} mi/yr
Ownership History
The number of owners is estimated
Type of owner Personal
Estimated miles driven per year ${o.perYear ?? "15,999"}/yr
Last reported odometer reading 204,118
01/30/2013 1 Example Toyota
Springfield, VA
Vehicle offered for sale
02/12/2014 6,472 Maryland
Motor Vehicle Dept.
Title or registration issued
First owner reported
Titled or registered as personal vehicle
Loan or lien reported
07/01/2014 12,180 Example Service
Vehicle serviced
12/17/2026 204,118 Example Motors
Vehicle offered for sale
12/18/2026 Example Motors
Vehicle serviced`;
