// Planting for Scene \u203a Objects \u203a Plants: trees for a street or a forecourt, and potted plants for a
// terrace or a foyer. All stand on the ground at their own centre and are sized to life.
//
// The potted ones arrived as a single scene of fifteen objects - five plants, each repeated three times and
// all stacked at the origin - so tools split them apart, kept one of each and stood them on the ground
// (tools/cars/split_plants.py). Their leaves are cut out by an alpha mask rather than modelled, which is why
// a two-metre bamboo costs fifty triangles; their textures were re-encoded to WebP, taking each file from
// about 730 KB to 170 KB, with the mask intact.
//
// The palms come in two builds of the same tree: the lighter at 34,480 triangles and the detailed at 68,147.
// Even the lighter one is half the whole traffic fleet, so they are for the few trees near the camera, with
// something cheaper behind them.
export const PLANT_GROUPS = [['all', 'All'], ['trees', 'Trees'], ['potted', 'Potted']];
export const PLANTS = [
  {"id": "plant-fan-palm", "name": "Chinese Fan Palm", "kind": "plant", "group": "potted", "note": "Fan palm · 1.53 m tall · Livistona chinensis", "file": "./models/plants/plant_fan_palm.glb", "thumb": "./models/plants/plant_fan_palm.png", "restricted": "Source not stated: check your rights before you publish.", "credit": {"title": "Livistona chinensis — Fan Palm"}},
  {"id":"plant-palm-light","name":"Coconut Palm","kind":"plant","group":"trees","note":"Mature palm \u00b7 15.6 m \u00b7 lighter build","file":"./models/plants/plant_palm_light.glb","thumb":"./models/plants/plant_palm_light.png","restricted":"Source not stated: check your rights before you publish.","credit":{"title":"Coconut Palm"}},
  {"id":"plant-palm-standard","name":"Coconut Palm (detailed)","kind":"plant","group":"trees","note":"Mature palm \u00b7 15.6 m \u00b7 twice the detail","file":"./models/plants/plant_palm_standard.glb","thumb":"./models/plants/plant_palm_standard.png","restricted":"Source not stated: check your rights before you publish.","credit":{"title":"Coconut Palm (detailed)"}},
  {"id":"plant-potted-1","name":"Trough of Grasses","kind":"plant","group":"potted","note":"Long planter \u00b7 2.5 m wide \u00b7 1.5 m tall","file":"./models/plants/plant_potted_1.glb","thumb":"./models/plants/plant_potted_1.png","restricted":"Source not stated: check your rights before you publish.","credit":{"title":"Trough of Grasses"}},
  {"id":"plant-potted-2","name":"Reeds in a Round Pot","kind":"plant","group":"potted","note":"Round planter \u00b7 1.5 m","file":"./models/plants/plant_potted_2.glb","thumb":"./models/plants/plant_potted_2.png","restricted":"Source not stated: check your rights before you publish.","credit":{"title":"Reeds in a Round Pot"}},
  {"id":"plant-potted-3","name":"Bamboo in a Black Pot","kind":"plant","group":"potted","note":"Dark round planter \u00b7 2.0 m","file":"./models/plants/plant_potted_3.glb","thumb":"./models/plants/plant_potted_3.png","restricted":"Source not stated: check your rights before you publish.","credit":{"title":"Bamboo in a Black Pot"}},
  {"id":"plant-potted-4","name":"Reeds in a Tapered Pot","kind":"plant","group":"potted","note":"Tapered planter \u00b7 1.7 m","file":"./models/plants/plant_potted_4.glb","thumb":"./models/plants/plant_potted_4.png","restricted":"Source not stated: check your rights before you publish.","credit":{"title":"Reeds in a Tapered Pot"}},
  {"id":"plant-potted-5","name":"Bamboo in a Tapered Pot","kind":"plant","group":"potted","note":"Tapered planter \u00b7 2.1 m","file":"./models/plants/plant_potted_5.glb","thumb":"./models/plants/plant_potted_5.png","restricted":"Source not stated: check your rights before you publish.","credit":{"title":"Bamboo in a Tapered Pot"}},
];
