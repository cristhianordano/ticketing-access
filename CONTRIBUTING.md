# Cómo trabajar en este repositorio

`main` siempre tiene que funcionar. Cada tarea va en una rama corta y entra por Pull Request.

## Ciclo de una tarea

```bash
git switch main && git pull
git switch -c fix/error-puerta
# trabajar y hacer commits chicos
git push -u origin HEAD
```

Después, en GitHub: abrir el Pull Request, esperar el check en verde, integrar con **Squash and merge** y borrar la rama.

## Reglas

1. Sin push directo a `main`.
2. Una rama por tarea, de un solo tema y de pocos días.
3. Si `main` avanzó: `git pull --rebase origin main`.
4. Nunca subir claves ni archivos `.env`: el repositorio es público.

## Nombres

- Ramas: `feat/…`, `fix/…`, `docs/…`
- Commits: `tipo(área): qué cambia`, por ejemplo `fix(taquilla): total correcto con cortesías`

## Antes de abrir el Pull Request

```bash
pnpm lint && pnpm typecheck && pnpm build && pnpm test
```
