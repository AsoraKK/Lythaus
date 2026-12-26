//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'update_partner_link409_response.g.dart';

/// UpdatePartnerLink409Response
///
/// Properties:
/// * [state]
@BuiltValue()
abstract class UpdatePartnerLink409Response implements Built<UpdatePartnerLink409Response, UpdatePartnerLink409ResponseBuilder> {
  @BuiltValueField(wireName: r'state')
  UpdatePartnerLink409ResponseStateEnum get state;
  // enum stateEnum {  pending,  };

  UpdatePartnerLink409Response._();

  factory UpdatePartnerLink409Response([void updates(UpdatePartnerLink409ResponseBuilder b)]) = _$UpdatePartnerLink409Response;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(UpdatePartnerLink409ResponseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<UpdatePartnerLink409Response> get serializer => _$UpdatePartnerLink409ResponseSerializer();
}

class _$UpdatePartnerLink409ResponseSerializer implements PrimitiveSerializer<UpdatePartnerLink409Response> {
  @override
  final Iterable<Type> types = const [UpdatePartnerLink409Response, _$UpdatePartnerLink409Response];

  @override
  final String wireName = r'UpdatePartnerLink409Response';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    UpdatePartnerLink409Response object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'state';
    yield serializers.serialize(
      object.state,
      specifiedType: const FullType(UpdatePartnerLink409ResponseStateEnum),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    UpdatePartnerLink409Response object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required UpdatePartnerLink409ResponseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'state':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(UpdatePartnerLink409ResponseStateEnum),
          ) as UpdatePartnerLink409ResponseStateEnum;
          result.state = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  UpdatePartnerLink409Response deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = UpdatePartnerLink409ResponseBuilder();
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

class UpdatePartnerLink409ResponseStateEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'pending')
  static const UpdatePartnerLink409ResponseStateEnum pending = _$updatePartnerLink409ResponseStateEnum_pending;

  static Serializer<UpdatePartnerLink409ResponseStateEnum> get serializer => _$updatePartnerLink409ResponseStateEnumSerializer;

  const UpdatePartnerLink409ResponseStateEnum._(String name): super(name);

  static BuiltSet<UpdatePartnerLink409ResponseStateEnum> get values => _$updatePartnerLink409ResponseStateEnumValues;
  static UpdatePartnerLink409ResponseStateEnum valueOf(String name) => _$updatePartnerLink409ResponseStateEnumValueOf(name);
}
