//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'fellowship_link.g.dart';

/// FellowshipLink
///
/// Properties:
/// * [title]
/// * [url]
@BuiltValue()
abstract class FellowshipLink implements Built<FellowshipLink, FellowshipLinkBuilder> {
  @BuiltValueField(wireName: r'title')
  String get title;

  @BuiltValueField(wireName: r'url')
  String get url;

  FellowshipLink._();

  factory FellowshipLink([void updates(FellowshipLinkBuilder b)]) = _$FellowshipLink;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(FellowshipLinkBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<FellowshipLink> get serializer => _$FellowshipLinkSerializer();
}

class _$FellowshipLinkSerializer implements PrimitiveSerializer<FellowshipLink> {
  @override
  final Iterable<Type> types = const [FellowshipLink, _$FellowshipLink];

  @override
  final String wireName = r'FellowshipLink';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    FellowshipLink object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'title';
    yield serializers.serialize(
      object.title,
      specifiedType: const FullType(String),
    );
    yield r'url';
    yield serializers.serialize(
      object.url,
      specifiedType: const FullType(String),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    FellowshipLink object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required FellowshipLinkBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'title':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.title = valueDes;
          break;
        case r'url':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.url = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  FellowshipLink deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = FellowshipLinkBuilder();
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
