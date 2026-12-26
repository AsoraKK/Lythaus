//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'discovery_options.g.dart';

/// Strict requires interests. Favourites must be interests. Exclusions take priority. Search history stays local.
///
/// Properties:
/// * [mode]
/// * [interests]
/// * [favourites]
/// * [excluded]
/// * [hiddenAuthors]
/// * [regions]
/// * [languages]
/// * [formats]
/// * [promotions] - Opt in to verified company offers in Following.
@BuiltValue()
abstract class DiscoveryOptions implements Built<DiscoveryOptions, DiscoveryOptionsBuilder> {
  @BuiltValueField(wireName: r'mode')
  DiscoveryOptionsModeEnum? get mode;
  // enum modeEnum {  balanced,  strict,  newest,  };

  @BuiltValueField(wireName: r'interests')
  BuiltList<String>? get interests;

  @BuiltValueField(wireName: r'favourites')
  BuiltList<String>? get favourites;

  @BuiltValueField(wireName: r'excluded')
  BuiltList<String>? get excluded;

  @BuiltValueField(wireName: r'hiddenAuthors')
  BuiltList<String>? get hiddenAuthors;

  @BuiltValueField(wireName: r'regions')
  BuiltList<String>? get regions;

  @BuiltValueField(wireName: r'languages')
  BuiltList<String>? get languages;

  @BuiltValueField(wireName: r'formats')
  BuiltList<DiscoveryOptionsFormatsEnum>? get formats;
  // enum formatsEnum {  text,  article,  image,  video,  artwork,  };

  /// Opt in to verified company offers in Following.
  @BuiltValueField(wireName: r'promotions')
  bool? get promotions;

  DiscoveryOptions._();

  factory DiscoveryOptions([void updates(DiscoveryOptionsBuilder b)]) = _$DiscoveryOptions;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(DiscoveryOptionsBuilder b) => b
      ..mode = const DiscoveryOptionsModeEnum._('balanced')
      ..promotions = false;

  @BuiltValueSerializer(custom: true)
  static Serializer<DiscoveryOptions> get serializer => _$DiscoveryOptionsSerializer();
}

class _$DiscoveryOptionsSerializer implements PrimitiveSerializer<DiscoveryOptions> {
  @override
  final Iterable<Type> types = const [DiscoveryOptions, _$DiscoveryOptions];

  @override
  final String wireName = r'DiscoveryOptions';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    DiscoveryOptions object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    if (object.mode != null) {
      yield r'mode';
      yield serializers.serialize(
        object.mode,
        specifiedType: const FullType(DiscoveryOptionsModeEnum),
      );
    }
    if (object.interests != null) {
      yield r'interests';
      yield serializers.serialize(
        object.interests,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
    if (object.favourites != null) {
      yield r'favourites';
      yield serializers.serialize(
        object.favourites,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
    if (object.excluded != null) {
      yield r'excluded';
      yield serializers.serialize(
        object.excluded,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
    if (object.hiddenAuthors != null) {
      yield r'hiddenAuthors';
      yield serializers.serialize(
        object.hiddenAuthors,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
    if (object.regions != null) {
      yield r'regions';
      yield serializers.serialize(
        object.regions,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
    if (object.languages != null) {
      yield r'languages';
      yield serializers.serialize(
        object.languages,
        specifiedType: const FullType(BuiltList, [FullType(String)]),
      );
    }
    if (object.formats != null) {
      yield r'formats';
      yield serializers.serialize(
        object.formats,
        specifiedType: const FullType(BuiltList, [FullType(DiscoveryOptionsFormatsEnum)]),
      );
    }
    if (object.promotions != null) {
      yield r'promotions';
      yield serializers.serialize(
        object.promotions,
        specifiedType: const FullType(bool),
      );
    }
  }

  @override
  Object serialize(
    Serializers serializers,
    DiscoveryOptions object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required DiscoveryOptionsBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'mode':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(DiscoveryOptionsModeEnum),
          ) as DiscoveryOptionsModeEnum;
          result.mode = valueDes;
          break;
        case r'interests':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.interests.replace(valueDes);
          break;
        case r'favourites':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.favourites.replace(valueDes);
          break;
        case r'excluded':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.excluded.replace(valueDes);
          break;
        case r'hiddenAuthors':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.hiddenAuthors.replace(valueDes);
          break;
        case r'regions':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.regions.replace(valueDes);
          break;
        case r'languages':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.languages.replace(valueDes);
          break;
        case r'formats':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(DiscoveryOptionsFormatsEnum)]),
          ) as BuiltList<DiscoveryOptionsFormatsEnum>;
          result.formats.replace(valueDes);
          break;
        case r'promotions':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.promotions = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  DiscoveryOptions deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = DiscoveryOptionsBuilder();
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

class DiscoveryOptionsModeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'balanced')
  static const DiscoveryOptionsModeEnum balanced = _$discoveryOptionsModeEnum_balanced;
  @BuiltValueEnumConst(wireName: r'strict')
  static const DiscoveryOptionsModeEnum strict = _$discoveryOptionsModeEnum_strict;
  @BuiltValueEnumConst(wireName: r'newest')
  static const DiscoveryOptionsModeEnum newest = _$discoveryOptionsModeEnum_newest;

  static Serializer<DiscoveryOptionsModeEnum> get serializer => _$discoveryOptionsModeEnumSerializer;

  const DiscoveryOptionsModeEnum._(String name): super(name);

  static BuiltSet<DiscoveryOptionsModeEnum> get values => _$discoveryOptionsModeEnumValues;
  static DiscoveryOptionsModeEnum valueOf(String name) => _$discoveryOptionsModeEnumValueOf(name);
}

class DiscoveryOptionsFormatsEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'text')
  static const DiscoveryOptionsFormatsEnum text = _$discoveryOptionsFormatsEnum_text;
  @BuiltValueEnumConst(wireName: r'article')
  static const DiscoveryOptionsFormatsEnum article = _$discoveryOptionsFormatsEnum_article;
  @BuiltValueEnumConst(wireName: r'image')
  static const DiscoveryOptionsFormatsEnum image = _$discoveryOptionsFormatsEnum_image;
  @BuiltValueEnumConst(wireName: r'video')
  static const DiscoveryOptionsFormatsEnum video = _$discoveryOptionsFormatsEnum_video;
  @BuiltValueEnumConst(wireName: r'artwork')
  static const DiscoveryOptionsFormatsEnum artwork = _$discoveryOptionsFormatsEnum_artwork;

  static Serializer<DiscoveryOptionsFormatsEnum> get serializer => _$discoveryOptionsFormatsEnumSerializer;

  const DiscoveryOptionsFormatsEnum._(String name): super(name);

  static BuiltSet<DiscoveryOptionsFormatsEnum> get values => _$discoveryOptionsFormatsEnumValues;
  static DiscoveryOptionsFormatsEnum valueOf(String name) => _$discoveryOptionsFormatsEnumValueOf(name);
}
