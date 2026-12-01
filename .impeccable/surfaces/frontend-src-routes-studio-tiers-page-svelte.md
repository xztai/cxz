---
version: 1
slug: "frontend-src-routes-studio-tiers-page-svelte"
primary_target: "frontend/src/routes/studio/tiers/+page.svelte"
related_targets: ["frontend/src/routes/studio/tiers/TierDialog.svelte"]
---

# Уровни подписки

Маршрут `/studio/tiers`. Режим Operate. Автор управляет уровнями подписки и видит вклад каждого уровня в доход.

## Direction contract

THESIS. Цена уровня определяет доступ к постам и место в списке. В каждой строке видны действующие подписки, месячный доход и его доля.

OWN-WORLD. Manrope, белые панели Студии, синий цвет основного действия и тонкие разделители строк.

STORY. Автор добавляет или изменяет уровень в диалоге, подтверждает удаление или архивацию и восстанавливает уровень из архива.

FIRST VIEWPORT. Счётчик стоит рядом с заголовком. Под шапкой подсказка связывает цену с доступом к постам. Название, описание и метрики занимают основную часть строки. Цена и действия справа, а на узком экране переходят под метрики.

FORM. Успешные действия подтверждаются уведомлением. Конфликт цены виден в форме или рядом с архивным уровнем. Архив свёрнут по умолчанию, бейджи в нём нейтрально-серые. seed: none (unavailable)

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
