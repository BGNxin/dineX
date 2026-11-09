# Module Status

| Module | Status | Dependencies |
|---|---|---|
| [Public menu and staff dashboard](public-menu-and-dashboard.md) | Frontend demo | Menu data; staff auth uses PostgreSQL |
| [Staff authentication and user management](staff-user-management.md) | PostgreSQL backend connected | Local PostgreSQL setup in [local-database.md](../local-database.md) |

Customer management and customer authentication are out of DINEX scope for the current frontend; the third-party online-ordering platform owns those records. Do not add an internal customer system unless the product boundary changes explicitly.
