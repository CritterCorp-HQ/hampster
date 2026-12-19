# Hampster empty-queue

Generated on 2026-12-19 with OpenAI’s built-in `image_gen.imagegen` tool using CritterCorp-HQ/styleguide references `src/assets/cast/hampster.png` and `src/assets/examples/tile-hampster.png`.

## Exact prompt

Single transparent PNG illustration. Copy reference hamster woman exactly, 1950s/60s cartoon, bold tapered black outlines, crisp angular silhouettes, solid flat fills without gradients or soft shading. One golden orange hamster, sharp rectangular black glasses, huge round cream cheeks and buck teeth, cream tummy and feet. Full body. Proudly holding a completely featureless blank teal book up to the tiny webcam dot above an open laptop screen. No barcodes or stripes. Laptop seen from back in three-quarter view. Square composition, breathing room around ears and props. Absolutely no text, letters, numbers, symbols, logos, signatures, speech bubbles or decorative marks anywhere. No scenery or shadows. Transparent background.

## Post-processing

Cleared alpha below 8/255 and removed isolated components smaller than 20 pixels or with peak alpha below 32/255. Trimmed to visible bounds with 24 px transparent padding per side. Compressed with `pngquant --quality=80-95 --speed 1 --strip --skip-if-larger --force --ext .png`.

Restored the bottom 24 px of transparent padding after quantization with Pillow.
