//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'custom_feed_filters.g.dart';

/// CustomFeedFilters
///
/// Properties:
/// * [sorting]
/// * [contentType]
/// * [isHome]
/// * [includeKeywords]
/// * [excludeKeywords]
/// * [includeAccounts]
/// * [excludeAccounts]
@BuiltValue()
abstract class CustomFeedFilters implements Built<CustomFeedFilters, CustomFeedFiltersBuilder> {
  @BuiltValueField(wireName: r'sorting')
  CustomFeedFiltersSortingEnum get sorting;
  // enum sortingEnum {  newest,  relevant,  local,  following,  };

  @BuiltValueField(wireName: r'contentType')
  CustomFeedFiltersContentTypeEnum get contentType;
  // enum contentTypeEnum {  mixed,  text,  image,  video,  };

  @BuiltValueField(wireName: r'isHome')
  bool get isHome;

  @BuiltValueField(wireName: r'includeKeywords')
  BuiltList<String>? get includeKeywords;

  @BuiltValueField(wireName: r'excludeKeywords')
  BuiltList<String>? get excludeKeywords;

  @BuiltValueField(wireName: r'includeAccounts')
  BuiltList<String>? get includeAccounts;

  @BuiltValueField(wireName: r'excludeAccounts')
  BuiltList<String>? get excludeAccounts;

  CustomFeedFilters._();

  factory CustomFeedFilters([void updates(CustomFeedFiltersBuilder b)]) = _$CustomFeedFilters;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(CustomFeedFiltersBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<CustomFeedFilters> get serializer => _$CustomFeedFiltersSerializer();
}

class _$CustomFeedFiltersSerializer implements PrimitiveSerializer<CustomFeedFilters> {
  @override
  final Iterable<Type> types = const [CustomFeedFilters, _$CustomFeedFilters];

  @override
  final String wireName = r'CustomFeedFilters';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    CustomFeedFilters object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'sorting';
    yield serializers.serialize(
      object.sorting,
      specifiedType: const FullType(CustomFeedFiltersSortingEnum),
    );
    yield r'contentType';
    yield serializers.serialize(
      object.contentType,
      specifiedType: const FullType(CustomFeedFiltersContentTypeEnum),
    );
    yield r'isHome';
    yield serializers.serialize(
      object.isHome,
      specifiedType: const FullType(bool),
    );
    if (object.includeKeywords != null) {
      yield r'includeKeywords';
      yield serializers.serialize(
        object.includeKeywords,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
    if (object.excludeKeywords != null) {
      yield r'excludeKeywords';
      yield serializers.serialize(
        object.excludeKeywords,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
    if (object.includeAccounts != null) {
      yield r'includeAccounts';
      yield serializers.serialize(
        object.includeAccounts,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
    if (object.excludeAccounts != null) {
      yield r'excludeAccounts';
      yield serializers.serialize(
        object.excludeAccounts,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
  }

  @override
  Object serialize(
    Serializers serializers,
    CustomFeedFilters object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required CustomFeedFiltersBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'sorting':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(CustomFeedFiltersSortingEnum),
          ) as CustomFeedFiltersSortingEnum;
          result.sorting = valueDes;
          break;
        case r'contentType':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(CustomFeedFiltersContentTypeEnum),
          ) as CustomFeedFiltersContentTypeEnum;
          result.contentType = valueDes;
          break;
        case r'isHome':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.isHome = valueDes;
          break;
        case r'includeKeywords':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.includeKeywords.replace(valueDes);
          break;
        case r'excludeKeywords':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.excludeKeywords.replace(valueDes);
          break;
        case r'includeAccounts':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.includeAccounts.replace(valueDes);
          break;
        case r'excludeAccounts':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.excludeAccounts.replace(valueDes);
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  CustomFeedFilters deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = CustomFeedFiltersBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}

class CustomFeedFiltersSortingEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'newest')
  static const CustomFeedFiltersSortingEnum newest = _$customFeedFiltersSortingEnum_newest;
  @BuiltValueEnumConst(wireName: r'relevant')
  static const CustomFeedFiltersSortingEnum relevant = _$customFeedFiltersSortingEnum_relevant;
  @BuiltValueEnumConst(wireName: r'local')
  static const CustomFeedFiltersSortingEnum local = _$customFeedFiltersSortingEnum_local;
  @BuiltValueEnumConst(wireName: r'following')
  static const CustomFeedFiltersSortingEnum following = _$customFeedFiltersSortingEnum_following;

  static Serializer<CustomFeedFiltersSortingEnum> get serializer => _$customFeedFiltersSortingEnumSerializer;

  const CustomFeedFiltersSortingEnum._(String name): super(name);

  static BuiltSet<CustomFeedFiltersSortingEnum> get values => _$customFeedFiltersSortingEnumValues;
  static CustomFeedFiltersSortingEnum valueOf(String name) => _$customFeedFiltersSortingEnumValueOf(name);
}

class CustomFeedFiltersContentTypeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'mixed')
  static const CustomFeedFiltersContentTypeEnum mixed = _$customFeedFiltersContentTypeEnum_mixed;
  @BuiltValueEnumConst(wireName: r'text')
  static const CustomFeedFiltersContentTypeEnum text = _$customFeedFiltersContentTypeEnum_text;
  @BuiltValueEnumConst(wireName: r'image')
  static const CustomFeedFiltersContentTypeEnum image = _$customFeedFiltersContentTypeEnum_image;
  @BuiltValueEnumConst(wireName: r'video')
  static const CustomFeedFiltersContentTypeEnum video = _$customFeedFiltersContentTypeEnum_video;

  static Serializer<CustomFeedFiltersContentTypeEnum> get serializer => _$customFeedFiltersContentTypeEnumSerializer;

  const CustomFeedFiltersContentTypeEnum._(String name): super(name);

  static BuiltSet<CustomFeedFiltersContentTypeEnum> get values => _$customFeedFiltersContentTypeEnumValues;
  static CustomFeedFiltersContentTypeEnum valueOf(String name) => _$customFeedFiltersContentTypeEnumValueOf(name);
}
