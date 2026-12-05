// Fires for Scene › Objects › Household › Fire. These carry no file: each one names a builder in
// fire.js and is made on the spot from primitives and a shader, so it weighs a few hundred triangles,
// arrives with no download, and can be placed as many times as you like.
//
// Each fire brings a light that gutters with it. The light casts no shadows - a fire is seldom the only
// light in a scene, and shadow maps are what cost - so it brightens what is near it without the expense.
export const FIRES = [
  {"id":"fire-campfire","name":"Campfire","kind":"household","group":"fire","note":"Logs in a ring of stones \u00b7 70 cm \u00b7 lights the ground around it","build":"campfire","thumb":"./models/fire/campfire.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-brazier","name":"Brazier","kind":"household","group":"fire","note":"Iron bowl on three legs \u00b7 1.5 m tall","build":"brazier","thumb":"./models/fire/brazier.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-firepit","name":"Gas Fire Pit","kind":"household","group":"fire","note":"Low flame over pebbles \u00b7 1.5 m long","build":"firepit","thumb":"./models/fire/firepit.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-torch","name":"Torch","kind":"household","group":"fire","note":"Standing torch \u00b7 1.75 m","build":"torch","thumb":"./models/fire/torch.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-candle","name":"Candle","kind":"household","group":"fire","note":"On a saucer \u00b7 16 cm \u00b7 a small, steady light","build":"candle","thumb":"./models/fire/candle.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-flamesmall","name":"Small Flame","kind":"household","group":"fire","note":"Flame alone \u00b7 34 cm \u00b7 nothing holding it","build":"flameSmall","thumb":"./models/fire/flamesmall.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-flamemedium","name":"Flame","kind":"household","group":"fire","note":"Flame alone \u00b7 85 cm \u00b7 put it on a hearth or a burner of your own","build":"flameMedium","thumb":"./models/fire/flamemedium.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-bonfire","name":"Bonfire","kind":"household","group":"fire","note":"Flame alone \u00b7 2.3 m \u00b7 lights a wide area","build":"bonfire","thumb":"./models/fire/bonfire.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-fireline","name":"Fire Line","kind":"household","group":"fire","note":"A row of flames \u00b7 2.6 m long \u00b7 for a gas burner or a trough","build":"fireline","thumb":"./models/fire/fireline.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-column","name":"Column of Fire","kind":"household","group":"fire","note":"Flame alone \u00b7 3.4 m \u00b7 deep red to orange, no white core","build":"column","thumb":"./models/fire/column.png","credit":{"title":"Built in code","author":"procedural"}},
  {"id":"fire-blendfire","name":"Simulated Fire","kind":"household","group":"fire","note":"Flame alone \u00b7 3.2 m \u00b7 64 rendered frames from a fluid simulation","build":"blendfire","thumb":"./models/fire/blendfire.png","credit":{"title":"Rendered from a Blender fluid-and-metaball simulation"}},
];
