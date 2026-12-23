# The interface in the films must BE our interface (owner's feedback: "different than what we have", colours and components "not polished")

Reference: appref/*.png (real app at 2x), appref/*.html (its markup), appref/styles.css (its tokens). Component sources: /home/user/handoff-ai/apps/web/src/components (thread/, composer/, sidebar/, ui/), icons: lucide (as the app imports them). Look at the PNGs at full size first.

What film 2 got wrong: beige panels, grey pills, floating rounded cards with soft shadows, black chat bubble, invented status rows. None of that exists in the app.
What the app is: pure white content (#fff), sidebar #f4f3f0, text #1d1c1a, secondary #57544e / #6b6760, 1 px lines #e9e7e2, no visible shadows, corner radius 6 to 12 px at 1x, Geist with tight weights, Geist Mono for IDs and repo names, real icons, dense and aligned. Messages are plain text beside a small avatar with "Name  Orchestrator · Lead  time" above, NOT bubbles. Composer: white, 12 px radius, line icons, repository picker, black round send button. Approval card: very light red fill, thin red-orange border, small caps "APPROVAL NEEDED · ...", bold question, one line of explanation, black "Approve" with a check icon, outlined "Always allow in this thread" and "Deny". Agents panel: avatar, name, @handle, role, state label.

Rules
1. Rebuild studio/kit components 1:1 from the real markup and tokens (same proportions, padding, radii, weights, line colours, icons), scaled up as VECTOR/DOM so they are crisp at any size. Overlay your component at 1x on the real PNG and compare; differences over 1-2 px or any wrong colour are bugs. Include side-by-sides in studio/ui-compare.png.
2. Only two intended differences: the brush avatars replace the old geometric ones (they are the new design), and sample content is good, varied fiction (no repeated rows, no "fake model", no octocat, no brand logos: use a neutral git-branch icon and a made-up repo such as acme/store). Button label stays "Approve" in the UI; big type may say "Ship it."
3. UI inside colour worlds sits as one exact white piece of the app on the colour (orange or ink), edges hard, no shadow haze.
4. If a component moves in 3D: whole and rigid like a real panel, correct perspective, its 1 px lines stay visible and don't shimmer, no blur on text that should be read, no bending, settles exactly into its place in the layout. If it can't look perfect, do it flat.
5. Orange in the big graphic worlds: #E2401F (the app's mark accent), the same everywhere.
