# Sample environments

Three original AI-generated backgrounds, created with the built-in OpenAI image generation tool using the running world's drawing-based encounter test beds as layout guides. No third-party map art was used. Prompts are retained in src/scenes/generation-prompts.json in the source repository.

Open **Compendium Packs → The Field Agent's Handbook → Sample Scenes**, then import the scenes you want into your world. These are environments with no actor or token dependencies. They do not create characters or encounters.

- **Warehouse Breach:** crate stacks block sight and movement, low pallets block movement only, loading door and office door start closed, and a locked east side personnel door supports flanking or badge entry.
- **Night Infiltration:** moonlit courtyard with security office, locked server-room door, service exit, full-cover outdoor utility unit, dim ambient moonlight, and local sconces.
- **Embassy Reception:** warm reception hall, office and cool-lit service kitchen, closed doors, terrace lanterns, and low-cover bar and terrace balustrades that block movement while allowing sight and sound.

All scenes use a 5-foot square grid, 1536 × 1024 backgrounds, and Foundry v14 levels, walls and lighting. Toggle the grid to taste. Furniture other than the explicitly walled cover is decorative; adjudicate cover as appropriate. No actors, NPCs, world journals, user IDs, or original test-bed drawing labels are included.

WebP quality 82 preserves the original pixel dimensions. Total background size: 749,470 bytes. Configure the scene darkness and lights to suit the session; the night map also has a blue night palette in its artwork.

New empty worlds receive these three scenes automatically on the first GM launch. Setup runs once, so deleted samples stay deleted. Existing worlds are left as they are; import samples from the compendium when wanted. Interrupted setup resumes on the next GM launch.

## Operation Glass Wake battlemaps

Two additional original AI-generated 1536 × 1024 WebP (quality 82) battlemaps are provided exclusively for the **Operation Glass Wake** sample adventure and are **not** added to the `Sample Scenes` compendium pack (which remains strictly 3 scenes):

- **Customs House Quay (`glass-wake-customs-quay.webp` / `src/scenes/glass-wake-customs-quay.json`):** rain-slick waterfront customs house with a public west colonnade arcade, planters and benches as low cover, a solid masonry dividing wall with an interior service door for parallel-scene LOS separation, an east bonded manifest office suite, a locked bonded manifest locker room, north street vehicle gate, and south quay water boundary.
- **Pier Seven Berth (`glass-wake-pier-seven.webp` / `src/scenes/glass-wake-pier-seven.json`):** foggy coastal ferry terminal with north van bays, a curved causeway pursuit lane with staggered jersey barriers and baggage trolleys, a toggleable south double gate, a central security archway and glass-fronted gatehouse booth, a glass-walled VIP Lounge overlooking the concourse with an east exit onto a private cabin-launch timber dock, and southeast ferry berth water bounds.

Both scenes follow the same 64px 5-foot square grid, Foundry v14 `levels`/`walls`/`lights` schema, and `flags.spycraft2.glassWakeSceneTemplate` convention. Prompts and layout notes are recorded in [src/scenes/generation-prompts.json](../../src/scenes/generation-prompts.json).
