# AGENTS.md — Engineering Contract

Follow these rules on all changes to WattWise:

1. **Preserve verified functionality**: Do not break or remove verified calculations, validations, or integrations.
2. **Follow the approved design**: Maintain the Energy Atlas 1.0 design system (`#193C31`, `#648575`, `#D6E7BA`, `#F4F3EC`, `#222925`, `#586B60`, `#FFFFFF`, `#D8DED3`, `#E2EBD6`). No glassmorphism, neon/glows, decorative gradients, backdrop blur, emoji nav icons, or fake testimonials/stats.
3. **Never expose credentials**: Never commit secrets, API keys, or tokens.
4. **Deterministic numerical calculations**: Keep all energy and cost math pure, deterministic, and isolated in `src/engine/`. Avoid premature rounding; guard against `NaN`, `Infinity`, and invalid inputs.
5. **Separate synthetic and real data**: Clearly label demonstration datasets as synthetic and keep them isolated from user/production records.
6. **Avoid unnecessary dependencies**: Keep the dependency footprint minimal and portable.
7. **Never fabricate test results**: Report only directly observed command outputs and verification results.
8. **Do not rewrite working modules**: Modify existing working code only when required by a specific task.
9. **Maintain responsive & accessible interfaces**: Support desktop and mobile viewports with >=44 px primary touch targets and clear keyboard focus states.
10. **No hardware requirements**: All features must remain 100% software-only.
11. **Keep optional AI independent**: Core calculations and workflows must function without external AI providers.
12. **Document architectural deviations**: Record any significant deviation from `BLUEPRINT.md` before or alongside implementation.
