# Arabic versions (owner's request: EVERY film in English AND Arabic)
Folders film1ar, film2ar, film3ar, film4ar, film5ar. English folders stay untouched.
Same design, quality, music and picture structure. It must feel designed in Arabic, not translated.

## Rules
- Right to left: text right-aligned, reading-order compositions mirrored, wipes and the boat follow. Send button on the left (arrow up). Approve right, Deny left. Phones and screens in the picture are RTL too.
- Do not mirror: agent avatars, check marks, the logo, digits. DO mirror the question-mark avatar: the Arabic mark is ؟.
- "Handoff" / "Handoff AI" stays Latin, isolated in Arabic lines (bidi), full stop on the correct side. Clock times and prices in Western digits (2:47, $48).
- Arabic letters join: never letter-space, never animate or colour single letters apart. Animate whole words or masks. Typing reshapes the growing string, caret at its LEFT end. A gag that depends on Latin letters gets a new gag that works with whole Arabic words.
- Font: the one chosen in film2ar (see film2ar/FONT.md). Same font in all five. Real bold, no fake weights. Nothing clips dots.
- Read every string at full size: joining, word order, dots.

## Role names
Investigator المحقّق، Fixer المُصلِح، Reviewer المُراجِع، Security الأمن، QA الفاحص، Test writer كاتب الاختبارات، Release الإطلاق

## Film 1, spoken (screen words follow it)
عندك خمسة وكلاء ذكاء اصطناعي. يعني... وظيفة جديدة. تنسخ. تلصق. وتشرح نفس الخلل، خمس مرات. المفروض أنك أنت المهندس. لكنك صرت أنت النسخ واللصق. إذن. سلّمها. قلها مرة واحدة. Handoff يقسّم العمل، ولكل جزء وكيله. واحد يجد السبب. واحد يكتب الإصلاح. وواحد يحاول كسره. ويمرّرون العمل بينهم. لا عبرك. وعند القرار المهم، يصلك سؤال واحد. وليس أربعين إشعاراً. نُطلقه؟ أطلقه. Handoff. لا تكن أنت النسخ واللصق.
Screen: NEW JOB = وظيفة جديدة ; COPY انسخ ; PASTE الصق ; EXPLAIN اشرح ; SAME BUG نفس الخلل ; AGAIN مرة ثانية ; YOU (on the clipboard) أنت ; Shipped = تم الإطلاق ; bug report = زر الدفع لا يعمل على هاتفي

## Film 3, spoken
الثانية وسبع وأربعون، ليلاً. شيء ما تعطّل. لا أحد مستيقظ. حسناً... لا أحد من البشر. Handoff يرى الخطأ، ويفتح محادثة. المحقّق يتتبّعه إلى سطر واحد، تغيّر يوم الثلاثاء. المُصلِح يكتب إصلاحاً. المُراجِع يعيده. المُصلِح يكتب إصلاحاً أفضل. الرابعة وعشر. الاختبارات تنجح. ثم... يتوقّف كل شيء. لأن الإطلاق قرارك أنت. السابعة والنصف. قهوة. رسالة واحدة. زر واحد. ما تعطّل ليلة أمس، نمتَ ولم تشعر به. Handoff.

## Film 4, on screen (no voice)
Meet the team. تعرّف على الفريق. ; Your AI agents وكلاء الذكاء الاصطناعي ; Finds out why. يعرف السبب. ; Never says works on my machine. لا يقول أبداً: يعمل على جهازي. ; Reads every line. / Yes, every line. يقرأ كل سطر. / نعم، كل سطر. ; Trusts nobody. Including Fixer. لا يثق بأحد. ولا حتى بالمُصلِح. ; Presses everything. Twice. يضغط كل شيء. مرتين. ; Makes sure it stays fixed. يتأكد أنه يبقى سليماً. ; Waits for your yes. ينتظر منك كلمة: نعم. ; Knows who's next. يعرف الدور على من.
Add dark mode. أضف الوضع الداكن. ; Every colour. كل الألوان. ; Switched. تم التبديل. ; Read it. Yes. قرأته. نعم. ; Safe. آمن. ; Every screen. Twice. كل شاشة. مرتين. ; Stays dark. يبقى داكناً. ; Ready. جاهز. ; Ready to ship. جاهز للإطلاق. ; And you? وأنت؟ ; Ship dark mode? نُطلق الوضع الداكن؟ ; Approve/Deny موافقة / رفض ; You get the good part. لك الجزء الممتع. ; Your team of AI agents. فريقك من وكلاء الذكاء الاصطناعي.

## Film 5, spoken
أهلاً. أنا باغ. أسكن في زر الدفع. من ثلاثة أسابيع. مكان جميل. هادئ. الناس رأوني. وقالوا: لازم نشوف هذا الموضوع. أعشق هذه الجملة. ثم هذا الصباح، أحدهم كتب سطراً واحداً في Handoff. واحداً. وفجأة، ظهرت عدسة مكبّرة. حسناً... هذا مفتاح ربط. فاختبأت في الشاشات الصغيرة. لا أحد يفحص الشاشات الصغيرة. إنهم يفحصون الشاشات الصغيرة. حتى إنهم لم يعقدوا اجتماعاً. والآن يوجد قارب. لماذا يوجد قارب؟ Handoff. كابوس كل باغ.

## Spoken lines shortened by audio (to fit the English slots; Arabic needs about twice the syllables)
Film 1: «يعني... وظيفة جديدة.» ; «Handoff يقسّم العمل، ولكل جزء وكيله.» ; «ويمرّرون العمل بينهم. لا عبرك.» ; «وعند القرار المهم، يصلك سؤال واحد.»
Film 3: «الثانية وسبع وأربعون، ليلاً.» ; «الرابعة وعشر.»
Exact line and word times: `audio/filmNar/words.json`. Where an Arabic line still starts later than the English one, the file says so in `notes`.
