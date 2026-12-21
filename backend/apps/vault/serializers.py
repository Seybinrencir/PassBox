"""The encrypted items as docs/crypto.md defines them. The server checks only their form."""

from rest_framework import serializers

from config.api import Base64Field, UuidField

# The largest value of the revision column.
MAX_REVISION = 2**31 - 1


class CiphertextField(Base64Field):
    """Whole blocks of 256 bytes, at most 64 KB of them, followed by the 16-byte tag of AES-GCM."""

    BLOCK = 256
    MAX_BLOCKS = 256
    TAG = 16

    def __init__(self, **kwargs) -> None:
        super().__init__(self.TAG + self.MAX_BLOCKS * self.BLOCK, **kwargs)

    def accepts(self, size: int) -> bool:
        blocks, rest = divmod(size - self.TAG, self.BLOCK)
        return rest == 0 and 1 <= blocks <= self.MAX_BLOCKS


class ItemSerializer(serializers.Serializer):
    """A change. `revision` is the one that the item gets, so the item had the one before it."""

    version = serializers.IntegerField(min_value=1, max_value=1)
    revision = serializers.IntegerField(min_value=2, max_value=MAX_REVISION)
    nonce = Base64Field(12)
    ciphertext = CiphertextField()


class NewItemSerializer(ItemSerializer):
    id = UuidField()
    revision = serializers.IntegerField(min_value=1, max_value=1)


class RevisionSerializer(serializers.Serializer):
    """The revision that the browser saw last."""

    revision = serializers.IntegerField(min_value=1, max_value=MAX_REVISION)


class PageSerializer(serializers.Serializer):
    after = UuidField(required=False)
