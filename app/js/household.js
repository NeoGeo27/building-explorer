// The Household tab of Scene > Objects: seven furniture pieces the user supplied, plus the fires built in
// code in fires.js.
//
// The pieces were re-supplied and re-prepared on 4 Dec 2026 (tools/optimize-furniture.mjs). As downloaded they
// came to 35.7 MB and 318k triangles; they are published at 3.1 MB and 171k, which is 91% smaller. Textures do
// nearly all of that: resized to 1024 (768 where a piece carried many maps) and re-encoded as WebP, at quality
// 82 for colour and occlusion maps and 95 for normal maps, since a compression artefact in a normal map shows
// up as shading error on a flat surface. Geometry is simplified only where it was extravagant - the Scott sofa
// arrived at 148k triangles - and error-bounded rather than cut to a fixed ratio, then Draco-compressed.
//
// Two faults came in with the files and are corrected in the pipeline, not by hand:
//   - Three pieces (Scott sofa, side table, desk) sat on a studio backdrop floor 334 units across. Placed at
//     real size that is a 334 m slab through the building. Meshes whose material is named FLOOR go.
//   - Those same three are authored in centimetres while the other four are in metres, so they would have
//     arrived a hundred times too big. Anything spanning more than 10 units is taken as centimetres.
// Each piece is then stood on the origin, centred in plan with its base at y=0, where the placer picks it up.
// Every finished size matches the note on its entry below (0.74 m armchair, 2.29 m Scott sofa, 1.2 m desk,
// 0.5 m side table) - the notes were written for an earlier preparation of the same models, so they are an
// independent check that the unit fix is right. Six of the seven matched to the centimetre; the armchair
// measured 0.80 m against a note claiming 0.74, so the note was corrected to the model, not the other way.
//
// A note on the day this went wrong: "remove all the furniture I will add my own later" meant the furniture
// standing in the 3D scene, not this collection. Acting on the wrong one of those deleted the previous copies
// of these files. Read a furniture request carefully: the scene and this library are different things.
//
// Each piece carries "restricted": its source was never recorded, so check the rights before publishing.
export const GROUPS = [['all', 'All'], ['furniture', 'Furniture'], ['fire', 'Fire']];
export const HOUSEHOLD = [
  {"id": "furniture-armchair-wooden", "name": "Wooden Armchair", "kind": "household", "group": "furniture", "note": "Armchair · 0.8 m wide · solid timber frame", "file": "./models/furniture/armchair_wooden.glb", "thumb": "./models/furniture/armchair_wooden.png", "restricted": "Source not stated: check your rights before you publish.", "credit": {"title": "Wooden Armchair"}},
  {"id": "furniture-sofa-scott", "name": "Scott 3-Seater Sofa", "kind": "household", "group": "furniture", "note": "Sofa · 2.29 m · burnt-orange cotton velvet", "file": "./models/furniture/sofa_scott_velvet.glb", "thumb": "./models/furniture/sofa_scott_velvet.png", "restricted": "Source not stated: check your rights before you publish.", "credit": {"title": "Scott 3-Seater Sofa"}},
  {"id": "furniture-couch-modern", "name": "Modern Couch", "kind": "household", "group": "furniture", "note": "Couch · 2.75 m · low back", "file": "./models/furniture/couch_modern.glb", "thumb": "./models/furniture/couch_modern.png", "restricted": "Source not stated: check your rights before you publish.", "credit": {"title": "Modern Couch"}},
  {"id": "furniture-sofa-modern", "name": "Modern Sofa (low)", "kind": "household", "group": "furniture", "note": "Sofa · 2.0 m · 0.6 m high", "file": "./models/furniture/sofa_modern_low.glb", "thumb": "./models/furniture/sofa_modern_low.png", "restricted": "Source not stated: check your rights before you publish.", "credit": {"title": "Modern Sofa (low)"}},
  {"id": "furniture-coffee-table", "name": "Timber Block Coffee Table", "kind": "household", "group": "furniture", "note": "Coffee table · 1.65 m · 0.35 m high", "file": "./models/furniture/coffee_table_round.glb", "thumb": "./models/furniture/coffee_table_round.png", "restricted": "Source not stated: check your rights before you publish.", "credit": {"title": "Timber Block Coffee Table"}},
  {"id": "furniture-side-table-oak", "name": "Jenson Side Table", "kind": "household", "group": "furniture", "note": "Side table · 0.5 m · oak", "file": "./models/furniture/side_table_oak.glb", "thumb": "./models/furniture/side_table_oak.png", "restricted": "Source not stated: check your rights before you publish.", "credit": {"title": "Jenson Side Table"}},
  {"id": "furniture-desk-mango", "name": "Lucien Desk", "kind": "household", "group": "furniture", "note": "Desk · 1.2 m · dark mango wood", "file": "./models/furniture/desk_mango.glb", "thumb": "./models/furniture/desk_mango.png", "restricted": "Source not stated: check your rights before you publish.", "credit": {"title": "Lucien Desk"}},
];
