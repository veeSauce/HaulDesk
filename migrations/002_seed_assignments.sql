insert into assignments (id, load_id, driver_id, load_json, milestone, assigned_at, updated_at, expected_dropoff, active)
values
(
  'asg-maya',
  'seed-maya',
  'drv-maya',
  '{
    "id":"seed-maya","source":"Fleet seed","sourceId":"seed-maya","sourceUrl":"","sourceKind":"simulated",
    "originCity":"Chicago","originState":"IL","destCity":"St. Louis","destState":"MO",
    "equipment":"Dry Van","equipmentGroup":"van","loadSize":"Full","weightLbs":41000,
    "pickupDate":"2026-12-25","loadedMiles":297,"loadedMilesBasis":"corridor estimate",
    "deadheadMiles":12,"postedRate":980,"rateNote":"Seeded dispatch assignment","loadedRpm":3.3,"allInRpm":3.17,
    "broker":"Northline Logistics","qualityScore":82,"scoreBasis":"seeded","scoreBreakdown":{},
    "counterOffer":1100,"meetsTargetRpm":true,"withinMaxDeadhead":true,"equipmentMatch":1
  }'::jsonb,
  'in_transit', now() - interval '90 minutes', now(), now() + interval '4 hours', true
),
(
  'asg-luis',
  'seed-luis',
  'drv-luis',
  '{
    "id":"seed-luis","source":"Fleet seed","sourceId":"seed-luis","sourceUrl":"","sourceKind":"simulated",
    "originCity":"Atlanta","originState":"GA","destCity":"Miami","destState":"FL",
    "equipment":"Reefer","equipmentGroup":"reefer","loadSize":"Full","weightLbs":39000,
    "pickupDate":"2026-12-25","loadedMiles":662,"loadedMilesBasis":"corridor estimate",
    "deadheadMiles":8,"postedRate":1980,"rateNote":"Seeded dispatch assignment","loadedRpm":2.99,"allInRpm":2.96,
    "broker":"Gulfstream Produce","qualityScore":78,"scoreBasis":"seeded","scoreBreakdown":{},
    "counterOffer":2200,"meetsTargetRpm":true,"withinMaxDeadhead":true,"equipmentMatch":1
  }'::jsonb,
  'in_transit', now() - interval '3 hours', now(), now() + interval '7 hours', true
),
(
  'asg-priya',
  'seed-priya',
  'drv-priya',
  '{
    "id":"seed-priya","source":"Fleet seed","sourceId":"seed-priya","sourceUrl":"","sourceKind":"simulated",
    "originCity":"Dallas","originState":"TX","destCity":"Phoenix","destState":"AZ",
    "equipment":"Dry Van","equipmentGroup":"van","loadSize":"Full","weightLbs":36000,
    "pickupDate":"2026-12-25","loadedMiles":1065,"loadedMilesBasis":"corridor estimate",
    "deadheadMiles":18,"postedRate":2550,"rateNote":"Seeded dispatch assignment","loadedRpm":2.39,"allInRpm":2.35,
    "broker":"Sunbelt Freight","qualityScore":74,"scoreBasis":"seeded","scoreBreakdown":{},
    "counterOffer":2800,"meetsTargetRpm":true,"withinMaxDeadhead":true,"equipmentMatch":1
  }'::jsonb,
  'loaded', now() - interval '40 minutes', now(), now() + interval '16 hours', true
),
(
  'asg-owen',
  'seed-owen',
  'drv-owen',
  '{
    "id":"seed-owen","source":"Fleet seed","sourceId":"seed-owen","sourceUrl":"","sourceKind":"simulated",
    "originCity":"Denver","originState":"CO","destCity":"Kansas City","destState":"MO",
    "equipment":"Flatbed","equipmentGroup":"flatbed","loadSize":"Full","weightLbs":44000,
    "pickupDate":"2026-12-25","loadedMiles":600,"loadedMilesBasis":"corridor estimate",
    "deadheadMiles":6,"postedRate":1725,"rateNote":"Seeded dispatch assignment","loadedRpm":2.88,"allInRpm":2.85,
    "broker":"High Plains Steel","qualityScore":80,"scoreBasis":"seeded","scoreBreakdown":{},
    "counterOffer":1900,"meetsTargetRpm":true,"withinMaxDeadhead":true,"equipmentMatch":1
  }'::jsonb,
  'in_transit', now() - interval '2 hours', now(), now() + interval '6 hours', true
),
(
  'asg-caleb',
  'seed-caleb',
  'drv-caleb',
  '{
    "id":"seed-caleb","source":"Fleet seed","sourceId":"seed-caleb","sourceUrl":"","sourceKind":"simulated",
    "originCity":"Newark","originState":"NJ","destCity":"Cleveland","destState":"OH",
    "equipment":"Reefer","equipmentGroup":"reefer","loadSize":"Full","weightLbs":33000,
    "pickupDate":"2026-12-25","loadedMiles":460,"loadedMilesBasis":"corridor estimate",
    "deadheadMiles":14,"postedRate":1540,"rateNote":"Seeded dispatch assignment","loadedRpm":3.35,"allInRpm":3.25,
    "broker":"Lakeshore Cold Chain","qualityScore":81,"scoreBasis":"seeded","scoreBreakdown":{},
    "counterOffer":1700,"meetsTargetRpm":true,"withinMaxDeadhead":true,"equipmentMatch":1
  }'::jsonb,
  'in_transit', now() - interval '70 minutes', now(), now() + interval '6 hours', true
)
on conflict (id) do nothing;
