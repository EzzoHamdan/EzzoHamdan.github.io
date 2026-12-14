# Keep the portfolio and GitHub profile in sync

Treat the [portfolio](https://github.com/EzzoHamdan/EzzoHamdan.github.io) and the
[personal profile README](https://github.com/EzzoHamdan/EzzoHamdan) as two views of the
same work. When changing either one, check the other in the same task. This applies to
biography, education, roles, projects, dates, contact links, design, artwork, motion
and the code that renders them. Preserve the same facts and visual identity even where
GitHub requires a shorter layout. The repositories do not update each other automatically.

- Use the portfolio's `src/data/profile.ts` as the source of truth for personal information.
  Update English and Arabic together and bump `site.updated` for content changes.
- When Ezzaldeen confirms a master's degree has been awarded, add the confirmed title,
  institution and dates to both Education sections, newest first. Keep the bachelor's
  degree. Never mark an expected degree as earned or guess missing details.
- In the profile repository, edit `build.mjs` and the relevant artwork in `source/`.
  Update the image descriptions too. Run `node build.mjs` to regenerate `README.md`
  and `assets/`. Follow [the profile maintenance guide](https://github.com/EzzoHamdan/EzzoHamdan/blob/main/MAINTAINING.md)
  for snapshots and animation.
- Run `npm run build && npm run check` in the portfolio. Compare the affected content,
  links and artwork on desktop and mobile, including the README in reduced motion.
  If either repository is unavailable, record exactly what still needs to be synchronized.
- Use the personal `EzzoHamdan` repositories and identity for this work. Keep the work
  account, its clones and global Git settings separate.
