import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const payload = JSON.parse(readFileSync('recipes.json', 'utf8'));
const recipes = payload.recipes || [];

test('publishes exactly five original demo recipes in the static fallback', () => {
  assert.equal(recipes.length, 5);
  assert.equal(new Set(recipes.map(recipe => recipe.id)).size, 5);

  for (const recipe of recipes) {
    assert.equal(recipe.isDemo, true);
    assert.equal(recipe.visibility, 'public');
    assert.equal(recipe.ownerUid, 'levashel-demo');
    assert.equal(recipe.sharedKitchenIds.length, 0);
    assert.equal(recipe.tags.includes('tal'), false);
    assert.equal(recipe.tags.includes('einav'), false);
    assert.equal(Boolean(recipe.content?.url), false);
    assert.match(recipe.content?.text || '', /מרכיבים/);
    assert.match(recipe.content?.text || '', /אופן ההכנה/);
  }
});

test('every demo recipe uses a generated project image', () => {
  for (const recipe of recipes) {
    assert.equal(recipe.content.images.length, 1);
    const imagePath = resolve('images', recipe.content.images[0]);
    assert.equal(existsSync(imagePath), true, `${imagePath} is missing`);
    assert.ok(statSync(imagePath).size > 100_000, `${imagePath} is unexpectedly small`);
    assert.deepEqual(
      [...readFileSync(imagePath).subarray(0, 3)],
      [0xff, 0xd8, 0xff],
      `${imagePath} is not a JPEG`
    );
  }
});

test('the signed-out surface introduces the demo catalogue and onboarding action', () => {
  const html = readFileSync('index.html', 'utf8');
  const source = readFileSync('app.js', 'utf8');
  const styles = readFileSync('styles.css', 'utf8');
  assert.match(html, /id="public-intro"/);
  assert.match(html, /id="public-intro-signin"/);
  assert.match(html, /חמישה מתכונים להתחלה/);
  assert.match(html, /שמירת מתכון מקישור, תמונה או טקסט/);
  assert.match(html, /ממשק נוח לבישול מספר מתכונים במקביל/);
  assert.match(html, /שיתוף ספרי מתכונים עם חברים ומשפחה/);
  assert.match(source, /ממשק נוח לבישול מספר מתכונים במקביל/);
  assert.match(
    styles,
    /\.public-intro h2\s*\{[\s\S]*?var\(--font-body\)/
  );
});

test('signed-in users can request kitchen access for admin approval', () => {
  const html = readFileSync('index.html', 'utf8');
  const source = readFileSync('app.js', 'utf8');
  const rules = readFileSync('firestore.rules', 'utf8');
  assert.match(html, /id="request-kitchen-access-form"/);
  assert.match(html, /id="account-access-requests-section"/);
  assert.match(source, /collection\('kitchenAccessRequests'\)/);
  assert.match(source, /approveKitchenAccessRequest/);
  assert.match(source, /sourceAccessRequestId/);
  assert.match(rules, /match \/kitchenAccessRequests\/\{accessRequestId\}/);
  assert.match(rules, /recipientMayResolve/);
});

test('demo recipes are clearly labeled on their cards', () => {
  const source = readFileSync('app.js', 'utf8');
  const styles = readFileSync('styles.css', 'utf8');
  assert.match(source, /recipe\?\.ownerUid === 'levashel-demo'/);
  assert.match(source, /class="recipe-demo-badge"[^>]*>DEMO<\/span>/);
  assert.match(styles, /\.recipe-demo-badge\s*\{/);
});

test('signed-in users can remove demos personally and copy them as normal recipes', () => {
  const source = readFileSync('app.js', 'utf8');
  const core = readFileSync('cookbook-v2-core.js', 'utf8');
  assert.match(source, /hiddenDemoRecipeIds:\s*firebase\.firestore\.FieldValue\.arrayUnion/);
  assert.match(source, /hiddenDemoRecipeIds\.has\(recipe\.id\)/);
  assert.match(core, /delete copy\.isDemo/);
});

test('recipe modal has modern share and delete actions and video-first opening', () => {
  const html = readFileSync('index.html', 'utf8');
  const source = readFileSync('app.js', 'utf8');
  assert.match(html, /id="modal-share"/);
  assert.match(html, /M12 15V3/);
  assert.match(html, /id="modal-delete"[\s\S]*?<svg/);
  assert.match(source, /if \(recipe\.type !== 'video'\)/);
  assert.match(source, /navigator\.share/);
  assert.match(source, /shareUrl\.searchParams\.set\('recipe', recipe\.id\)/);
});

test('Cookbook v2 never caches a private recipe collection device-wide', () => {
  const source = readFileSync('app.js', 'utf8');
  assert.match(source, /where\('visibility', '==', 'public'\)/);
  assert.match(source, /where\('ownerUid', '==', viewerUid\)/);
  assert.match(
    source,
    /function updateRecipesCache\(\) \{\s+if \(COOKBOOK_V2_ENABLED\) return;/
  );
});

test('startup waits for auth and batches accessible recipe reads', () => {
  const source = readFileSync('app.js', 'utf8');
  assert.match(source, /const initialAuthReady = setupAuth\(\)/);
  assert.match(source, /await initialAuthReady/);
  assert.match(
    source,
    /where\(firebase\.firestore\.FieldPath\.documentId\(\), 'in', chunk\)/
  );
  assert.match(source, /index \+= 30/);
});

test('kitchen invitation acceptance never reads the private kitchen before joining', () => {
  const source = readFileSync('app.js', 'utf8');
  const start = source.indexOf('async function acceptInvitation');
  const end = source.indexOf('async function declineInvitation', start);
  const acceptanceSource = source.slice(start, end);

  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(acceptanceSource, /transaction\.get\(kitchenRef\)/);
  assert.match(
    acceptanceSource,
    /memberIds: firebase\.firestore\.FieldValue\.arrayUnion\(currentUser\.uid\)/
  );
  assert.match(acceptanceSource, /await joinBatch\.commit\(\)/);
  assert.match(source, /CookbookV2Core\.chunkKitchenRecipeGrantIds\(recipeIds\)/);
});

test('Netta has a dedicated owner label and compatibility chef metadata', () => {
  const source = readFileSync('app.js', 'utf8');
  const html = readFileSync('index.html', 'utf8');

  assert.match(
    source,
    /\{ id: 'netta', name: 'Netta', icon: '👩‍🍳',[\s\S]*?alwaysShow: true \}/
  );
  assert.match(source, /USERNAME_TO_CHEF_TAG = \{[\s\S]*?netta: 'netta'/);
  assert.match(
    source,
    /function getCurrentChefTag\(\)[\s\S]*?normalizeUsername\(userProfile\?\.username/
  );
  assert.equal((source.match(/const personTag = getCurrentChefTag\(\);/g) || []).length, 3);
  assert.match(source, /const currentChefTag = getCurrentChefTag\(\);/);
  assert.match(html, /id="owner-filter-pills"/);
  assert.match(source, /function renderOwnerFilters\(\)/);
  assert.match(source, /CHEF_TAG_IDS\.has\(tag\.id\)/);
});

test('owner and kitchen controls are accessible multi-select rails', () => {
  const html = readFileSync('index.html', 'utf8');
  const source = readFileSync('app.js', 'utf8');
  const core = readFileSync('cookbook-v2-core.js', 'utf8');

  assert.doesNotMatch(html, /id="library-kitchen-select"/);
  assert.match(html, /id="library-kitchen-pills"[\s\S]*?role="group"/);
  assert.match(html, /id="owner-filter-pills"[\s\S]*?role="group"/);
  assert.match(source, /let selectedLibraryKitchenIds = new Set\(\)/);
  assert.match(source, /let selectedOwnerUids = new Set\(\)/);
  assert.match(source, /selectedLibraryKitchenIds\.add\(kitchenId\)/);
  assert.match(source, /selectedOwnerUids\.add\(ownerUid\)/);
  assert.match(core, /recipeMatchesKitchenSelection/);
  assert.match(core, /recipeMatchesOwnerSelection/);
});

test('chef tags stay stored but are not rendered as attribute filters', () => {
  const source = readFileSync('app.js', 'utf8');

  assert.match(source, /const ATTRIBUTE_TAGS = AVAILABLE_TAGS\.filter/);
  assert.match(source, /importTagsSelector\.innerHTML = ATTRIBUTE_TAGS\.map/);
  assert.match(source, /tagsEditor\.innerHTML = ATTRIBUTE_TAGS\.map/);
  assert.match(source, /const recipeTags = \(recipe\.tags \|\| autoTagRecipe\(recipe\)\)[\s\S]*?CHEF_TAG_IDS\.has/);
});

test('kitchen scope and kitchen names form a clear filtering hierarchy', () => {
  const html = readFileSync('index.html', 'utf8');
  const source = readFileSync('app.js', 'utf8');
  const styles = readFileSync('styles.css', 'utf8');

  assert.match(html, /class="library-switcher"/);
  assert.match(html, /data-library-scope="all"[\s\S]*?>הכול</);
  assert.match(html, /data-library-scope="mine"[\s\S]*?>המטבח שלי</);
  assert.match(html, /data-library-scope="shared"[\s\S]*?>מטבחים משותפים</);
  assert.match(html, /id="library-scope-hint"[\s\S]*?כל המתכונים שיש לחשבון שלך הרשאה לראות/);
  assert.match(source, /let currentLibraryScope = 'all'/);
  assert.match(source, /scope: currentLibraryScope/);
  assert.match(source, /mineScope: 'המטבח שלי'/);
  assert.match(source, /sharedScope: 'מטבחים משותפים'/);
  assert.match(source, /personalKitchenId: userProfile\?\.personalKitchenId/);
  assert.match(source, /libraryKitchenFilter\.hidden = currentLibraryScope === 'mine'/);
  assert.match(source, /allSharedKitchens: 'כל המטבחים המשותפים'/);
  assert.match(
    source,
    /currentLibraryScope = kitchen\?\.type === 'personal' \? 'mine' : 'shared'/
  );
  assert.match(source, /function activeRecipeCountContexts\(/);
  assert.match(source, /function emptyRecipeStateCopy\(/);
  assert.match(source, /המטבח האישי שלך עדיין ריק/);
  assert.match(styles, /\.library-switcher/);
  assert.match(html, /id="library-kitchen-pills"/);
  assert.match(html, /id="kitchen-filter-label">לפי מטבח</);
  assert.match(html, /id="owner-filter-label">מתכונים של:/);
  assert.match(source, /ownerFilter: 'מתכונים של:'/);
  assert.match(
    styles,
    /\.kitchen-filter-pill\.active \{[\s\S]*?color: #fffaf2;[\s\S]*?background: #87432f;/
  );
  assert.doesNotMatch(
    source,
    /selectedLibraryKitchenIds\.add\(kitchenId\);\s*currentLibraryScope = 'all'/
  );
});

test('new and existing owner recipes can be assigned to shared kitchens', () => {
  const html = readFileSync('index.html', 'utf8');
  const source = readFileSync('app.js', 'utf8');
  const rules = readFileSync('firestore.rules', 'utf8');

  assert.match(html, /id="add-recipe-kitchen-options"/);
  assert.match(html, /id="recipe-kitchens-modal"/);
  assert.match(source, /function linkRecipeToKitchens\(/);
  assert.match(source, /data-action="link-recipe-kitchens"/);
  assert.match(source, /grantKind: 'kitchen'/);
  assert.match(rules, /ownerKitchenLinkIsValid/);
  assert.match(rules, /validRecipeOwnerLinkUpdate/);
});
