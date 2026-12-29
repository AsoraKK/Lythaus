//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:lythaus_api_client/src/model/publication_refusal_details.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'publication_refusal.g.dart';

/// PublicationRefusal
///
/// Properties:
/// * [code]
/// * [message]
/// * [details]
@BuiltValue()
abstract class PublicationRefusal implements Built<PublicationRefusal, PublicationRefusalBuilder> {
  @BuiltValueField(wireName: r'code')
  PublicationRefusalCodeEnum get code;
  // enum codeEnum {  content_blocked,  AI_CONTENT_BLOCKED,  publication_checks_inconclusive,  publication_checks_unavailable,  publication_revision_changed,  };

  @BuiltValueField(wireName: r'message')
  String get message;

  @BuiltValueField(wireName: r'details')
  PublicationRefusalDetails? get details;

  PublicationRefusal._();

  factory PublicationRefusal([void updates(PublicationRefusalBuilder b)]) = _$PublicationRefusal;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(PublicationRefusalBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<PublicationRefusal> get serializer => _$PublicationRefusalSerializer();
}

class _$PublicationRefusalSerializer implements PrimitiveSerializer<PublicationRefusal> {
  @override
  final Iterable<Type> types = const [PublicationRefusal, _$PublicationRefusal];

  @override
  final String wireName = r'PublicationRefusal';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    PublicationRefusal object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'code';
    yield serializers.serialize(
      object.code,
      specifiedType: const FullType(PublicationRefusalCodeEnum),
    );
    yield r'message';
    yield serializers.serialize(
      object.message,
      specifiedType: const FullType(String),
    );
    if (object.details != null) {
      yield r'details';
      yield serializers.serialize(
        object.details,
        specifiedType: const FullType(PublicationRefusalDetails),
      );
    }
  }

  @override
  Object serialize(
    Serializers serializers,
    PublicationRefusal object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required PublicationRefusalBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'code':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(PublicationRefusalCodeEnum),
          ) as PublicationRefusalCodeEnum;
          result.code = valueDes;
          break;
        case r'message':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.message = valueDes;
          break;
        case r'details':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(PublicationRefusalDetails),
          ) as PublicationRefusalDetails;
          result.details.replace(valueDes);
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  PublicationRefusal deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = PublicationRefusalBuilder();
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

class PublicationRefusalCodeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'content_blocked')
  static const PublicationRefusalCodeEnum contentBlocked = _$publicationRefusalCodeEnum_contentBlocked;
  @BuiltValueEnumConst(wireName: r'AI_CONTENT_BLOCKED')
  static const PublicationRefusalCodeEnum AI_CONTENT_BLOCKED = _$publicationRefusalCodeEnum_AI_CONTENT_BLOCKED;
  @BuiltValueEnumConst(wireName: r'publication_checks_inconclusive')
  static const PublicationRefusalCodeEnum publicationChecksInconclusive = _$publicationRefusalCodeEnum_publicationChecksInconclusive;
  @BuiltValueEnumConst(wireName: r'publication_checks_unavailable')
  static const PublicationRefusalCodeEnum publicationChecksUnavailable = _$publicationRefusalCodeEnum_publicationChecksUnavailable;
  @BuiltValueEnumConst(wireName: r'publication_revision_changed')
  static const PublicationRefusalCodeEnum publicationRevisionChanged = _$publicationRefusalCodeEnum_publicationRevisionChanged;

  static Serializer<PublicationRefusalCodeEnum> get serializer => _$publicationRefusalCodeEnumSerializer;

  const PublicationRefusalCodeEnum._(String name): super(name);

  static BuiltSet<PublicationRefusalCodeEnum> get values => _$publicationRefusalCodeEnumValues;
  static PublicationRefusalCodeEnum valueOf(String name) => _$publicationRefusalCodeEnumValueOf(name);
}
