"""Build the single-file game: python3 build.py  ->  index.html (repo root, served by GitHub Pages).
python3 build.py dev  ->  dev.html that loads src/*.js separately (easier debugging)."""
import sys, os
here = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(here, 'src', 'index.src.html')).read()
mode = sys.argv[1] if len(sys.argv) > 1 else 'prod'
for tag, f in [('PHYSICS', 'physics.js'), ('RENDER', 'render.js'), ('GAME', 'game.js')]:
    if mode == 'dev':
        src = src.replace(f'<!--{tag}-->', f'<script src="src/{f}"></script>')
    else:
        src = src.replace(f'<!--{tag}-->', '<script>\n' + open(os.path.join(here, 'src', f)).read() + '\n</script>')
open(os.path.join(here, 'dev.html' if mode == 'dev' else 'index.html'), 'w').write(src)
