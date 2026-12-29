//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'publication_refusal_details.g.dart';

/// PublicationRefusalDetails
///
/// Properties:
/// * [appealEligible]
/// * [caseId]
@BuiltValue()
abstract class PublicationRefusalDetails implements Built<PublicationRefusalDetails, PublicationRefusalDetailsBuilder> {
  @BuiltValueField(wireName: r'appealEligible')
  bool get appealEligible;

  @BuiltValueField(wireName: r'caseId')
  String? get caseId;

  PublicationRefusalDetails._();

  factory PublicationRefusalDetails([void updates(PublicationRefusalDetailsBuilder b)]) = _$PublicationRefusalDetails;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(PublicationRefusalDetailsBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<PublicationRefusalDetails> get serializer => _$PublicationRefusalDetailsSerializer();
}

class _$PublicationRefusalDetailsSerializer implements PrimitiveSerializer<PublicationRefusalDetails> {
  @override
  final Iterable<Type> types = const [PublicationRefusalDetails, _$PublicationRefusalDetails];

  @override
  final String wireName = r'PublicationRefusalDetails';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    PublicationRefusalDetails object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'appealEligible';
    yield serializers.serialize(
      object.appealEligible,
      specifiedType: const FullType(bool),
    );
    if (object.caseId != null) {
      yield r'caseId';
      yield serializers.serialize(
        object.caseId,
        specifiedType: const FullType(String),
      );
    }
  }

  @override
  Object serialize(
    Serializers serializers,
    PublicationRefusalDetails object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required PublicationRefusalDetailsBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'appealEligible':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.appealEligible = valueDes;
          break;
        case r'caseId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.caseId = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  PublicationRefusalDetails deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = PublicationRefusalDetailsBuilder();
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
