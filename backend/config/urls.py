from django.urls import include, path

from apps.accounts import views as accounts
from apps.audit.views import history
from apps.instance import invites as admin_invites
from apps.instance import settings as admin_settings
from apps.instance import system
from apps.instance import users as admin_users
from apps.instance.views import health
from apps.security import views as security
from apps.vault import views as vault

# A new endpoint also goes into tests/test_isolation.py, which fails without it.
api = [
    path("health/", health),
    path("auth/csrf/", accounts.csrf),
    path("auth/registration/", accounts.registration),
    path("auth/prelogin/", accounts.prelogin),
    path("auth/invite/", accounts.invite),
    path("auth/register/", accounts.register),
    path("auth/verify-email/", accounts.verify_email),
    path("auth/login/", accounts.login),
    path("auth/2fa/", security.two_factor_login),
    path("auth/recovery/start/", security.recovery_start),
    path("auth/recovery/verify/", security.recovery_verify),
    path("auth/recovery/complete/", security.recovery_complete),
    path("auth/logout/", accounts.logout),
    path("account/", accounts.account),
    path("account/password/", security.change_password),
    path("account/recovery-key/", security.renew_recovery_key),
    path("account/2fa/", security.start_two_factor),
    path("account/2fa/confirm/", security.confirm_two_factor),
    path("account/2fa/disable/", security.disable_two_factor),
    path("account/sessions/", security.sessions),
    path("account/sessions/<uuid:session_id>/", security.SessionView.as_view()),
    path("account/audit/", history),
    path("vaults/", vault.vaults),
    path("vaults/<uuid:vault_id>/items/", vault.ItemsView.as_view()),
    path("vaults/<uuid:vault_id>/items/<uuid:item_id>/", vault.ItemView.as_view()),
    path("admin/users/", admin_users.users),
    path("admin/users/<uuid:user_id>/", admin_users.UserView.as_view()),
    path("admin/users/<uuid:user_id>/2fa/", admin_users.UserTwoFactorView.as_view()),
    path("admin/invites/", admin_invites.InvitesView.as_view()),
    path("admin/invites/<uuid:invite_id>/", admin_invites.InviteView.as_view()),
    path("admin/settings/", admin_settings.SettingsView.as_view()),
    path("admin/health/", system.system_status),
    path("admin/test-email/", system.try_email),
]

urlpatterns = [path("api/v1/", include(api))]
