from django.urls import path

from apps.instance.views import health

urlpatterns = [
    path("api/v1/health/", health),
]
