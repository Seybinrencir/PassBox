from django.urls import include, path

from apps.accounts import views as accounts
from apps.instance.views import health
from apps.vault import views as vault

# A new endpoint also goes into tests/test_isolation.py, which fails without it.
api = [
    path("health/", health),
    path("auth/csrf/", accounts.csrf),
    path("auth/prelogin/", accounts.prelogin),
    path("auth/invite/", accounts.invite),
    path("auth/register/", accounts.register),
    path("auth/verify-email/", accounts.verify_email),
    path("auth/login/", accounts.login),
    path("auth/logout/", accounts.logout),
    path("account/", accounts.account),
    path("vaults/", vault.vaults),
    path("vaults/<uuid:vault_id>/items/", vault.ItemsView.as_view()),
    path("vaults/<uuid:vault_id>/items/<uuid:item_id>/", vault.ItemView.as_view()),
    path("admin/invites/", accounts.admin_invites),
]

urlpatterns = [path("api/v1/", include(api))]
