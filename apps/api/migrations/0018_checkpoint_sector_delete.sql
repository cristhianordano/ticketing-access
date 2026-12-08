-- Editar una puerta reemplaza su lista de sectores. Solo esta tabla de enlace permite borrar filas (RLS sigue aplicando).
GRANT DELETE ON catalog.checkpoint_sector TO acceso_app;
